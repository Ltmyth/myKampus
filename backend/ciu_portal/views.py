import uuid
import csv
import re
import random
import logging

logger = logging.getLogger(__name__)
from django.db import models
from django.utils import timezone
from django.http import HttpResponse
from django.conf import settings
from rest_framework import viewsets, status, permissions, generics, serializers
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.decorators import action
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from rest_framework_simplejwt.views import TokenObtainPairView
from rest_framework_simplejwt.tokens import RefreshToken

from .models import (
    User, Faculty, Invitation, Course, CourseUnit, Application, Exam, Question, 
    ExamAttempt, Test, TestQuestion, TestAttempt, ClassContent, AttendanceSession, AttendanceRecord,
    ClassTimetable, ExamTimetable, SystemLog, ProctoringSetting, SystemNoticeSetting, log_system_event,
    TemporaryClearance, QuestionBank, QuestionBankItem, ProctorSnapshot,
    Notification, ProctorMessage, ClearanceGateSetting
)
from .serializers import (
    resolve_user_faculty,
    UserSerializer, UserCreateSerializer, AdminUserSerializer, FacultySerializer,
    InvitationSerializer, CourseSerializer, CourseUnitSerializer, ApplicationSerializer, ApplicationReviewSerializer,
    ExamSerializer, QuestionLecturerSerializer, QuestionStudentSerializer, ExamAttemptSerializer,
    TestSerializer, TestQuestionLecturerSerializer, TestQuestionStudentSerializer, TestAttemptSerializer,
    ClassContentSerializer, AttendanceSessionSerializer, AttendanceRecordSerializer,
    ClassTimetableSerializer, ExamTimetableSerializer, SystemLogSerializer, ProctoringSettingSerializer,
    SystemNoticeSettingSerializer, ClearanceGateSettingSerializer,
    TemporaryClearanceSerializer, QuestionBankSerializer, QuestionBankItemSerializer, ProctorSnapshotSerializer,
    NotificationSerializer, ProctorMessageSerializer
)

from .permissions import (
    IsAdmin, IsPlatformCoordinator, IsDVC, IsDean, IsFacultyAdmin, IsRegistrar,
    IsLecturer, IsStudent, IsStaffUser, IsExecutiveReadOnly,
    IsAccountsPersonnel, CanIssueTemporaryClearance, IsStrictSystemAdmin
)
from .clearance import fetch_external_cleared_students, check_student_clearance, batch_preload_clearance

def authenticate_token_param(request):
    if not request.user or not request.user.is_authenticated:
        token_str = request.query_params.get('token')
        if token_str:
            try:
                from rest_framework_simplejwt.tokens import AccessToken
                validated_token = AccessToken(token_str)
                user_id = validated_token['user_id']
                user = User.objects.get(id=user_id)
                request.user = user
            except Exception:
                pass


def create_notification(recipient, title, message, notification_type='system', sender=None, action_url=None, metadata=None):
    try:
        if not recipient:
            return None
        return Notification.objects.create(
            recipient=recipient,
            sender=sender,
            title=title,
            message=message,
            notification_type=notification_type,
            action_url=action_url,
            metadata=metadata or {}
        )
    except Exception as e:
        logger.error(f"Error creating notification: {e}")
        return None

# 1. Custom JWT Token Auth to return role & profile info directly on login
class MyTokenObtainPairSerializer(TokenObtainPairSerializer):
    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)
        # Generate new unique session key to enforce single user device session
        session_key = uuid.uuid4().hex
        user.active_session_key = session_key
        user.save(update_fields=['active_session_key'])
        token['session_key'] = session_key
        token['role'] = user.role
        token['username'] = user.username
        return token

    def validate(self, attrs):
        username_input = attrs.get(self.username_field, '').strip()
        password = attrs.get('password')

        clean_norm = lambda x: re.sub(r'[\s/_-]+', '', str(x or '')).upper()
        norm_input = clean_norm(username_input)

        # Match user by reg_number, username, or email
        user_obj = User.objects.filter(
            models.Q(reg_number__iexact=username_input) |
            models.Q(username__iexact=username_input) |
            models.Q(email__iexact=username_input)
        ).first()

        if not user_obj and norm_input:
            for s in User.objects.filter(role='student'):
                s_reg = clean_norm(s.reg_number or s.registration_number or '')
                s_user = clean_norm(s.username or '')
                if s_reg == norm_input or s_user == norm_input:
                    user_obj = s
                    break

        if user_obj:
            if not user_obj.is_active:
                raise serializers.ValidationError({
                    "detail": f"Account Suspended: This account ({user_obj.username}) has been suspended by the System Administrator. Access is temporarily revoked."
                })
            try:
                notice = SystemNoticeSetting.objects.first()
                if notice and notice.is_active and notice.is_blocking:
                    if user_obj.role not in ['admin', 'platform_coordinator']:
                        raise serializers.ValidationError({
                            "detail": f"System Maintenance in Progress: {notice.message or 'The portal is currently undergoing critical updates and is temporarily closed for regular sign-in. Please try again shortly.'}"
                        })
            except serializers.ValidationError:
                raise
            except Exception:
                pass

            if user_obj.role == 'student':
                student_reg = (user_obj.reg_number or user_obj.registration_number or '').upper()
                norm_student_reg = clean_norm(student_reg)
                norm_user = clean_norm(user_obj.username)
                if norm_input not in [norm_student_reg, norm_user]:
                    raise serializers.ValidationError({
                        "detail": f"Students must log in using their official Registration Number (e.g. {student_reg or '2026/CIU/FST/001'}). Username login is not permitted for students."
                    })
            attrs[self.username_field] = user_obj.username

        data = super().validate(attrs)
        clearance_info = check_student_clearance(self.user)
        faculties = get_user_assigned_faculties(self.user)
        faculty_details = [{'id': f.id, 'code': f.code, 'name': f.name} for f in faculties]

        data['user'] = {
            'id': self.user.id,
            'username': self.user.username,
            'email': self.user.email,
            'role': self.user.role,
            'gender': self.user.gender,
            'gender_display': self.user.get_gender_display(),
            'first_name': self.user.first_name,
            'last_name': self.user.last_name,
            'reg_number': self.user.reg_number or self.user.registration_number,
            'registration_number': self.user.registration_number,
            'faculty': self.user.faculty_id,
            'faculty_code': self.user.faculty.code if self.user.faculty else (faculty_details[0]['code'] if faculty_details else None),
            'faculty_name': self.user.faculty.name if self.user.faculty else (faculty_details[0]['name'] if faculty_details else None),
            'assigned_faculties': [f.id for f in faculties],
            'assigned_faculty_details': faculty_details,
            'year_of_study': self.user.year_of_study,
            'semester': self.user.semester,
            'entry_year': self.user.entry_year,
            'intake': self.user.intake,
            'tuition_paid_percentage': clearance_info['tuition_paid_percentage'],
            'is_exam_cleared': clearance_info['is_exam_cleared'],
            'is_test_cleared': clearance_info['is_test_cleared'],
            'is_test_50_gate_enabled': clearance_info.get('is_test_50_gate_enabled', True),
            'is_exam_100_gate_enabled': clearance_info.get('is_exam_100_gate_enabled', True),
            'clearance_source': clearance_info['source'],
            'must_change_password': self.user.must_change_password,
            'is_active': self.user.is_active,
            'active_session_key': self.user.active_session_key
        }
        log_system_event(self.user, f"User Login Success ({self.user.role})", level="INFO")
        return data

class MyTokenObtainPairView(TokenObtainPairView):
    serializer_class = MyTokenObtainPairSerializer

# 2. Registration View (Open registration creates Student account, or uses Invite Code for role assignment)
class RegisterView(generics.CreateAPIView):
    queryset = User.objects.all()
    serializer_class = UserCreateSerializer
    permission_classes = [permissions.AllowAny]

# 3. User Profile Endpoint
class ProfileView(generics.RetrieveUpdateAPIView):
    serializer_class = UserSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_object(self):
        return self.request.user

# 3b. Student / User Change Password Endpoint
class ChangePasswordView(generics.GenericAPIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        user = request.user
        current_password = request.data.get('current_password') or request.data.get('old_password')
        new_password = request.data.get('new_password') or request.data.get('password')

        if not current_password or not new_password:
            return Response({'detail': 'Both current password and new password are required.'}, status=status.HTTP_400_BAD_REQUEST)

        if not user.check_password(current_password):
            return Response({'detail': 'Current password does not match.'}, status=status.HTTP_400_BAD_REQUEST)

        if str(current_password).strip() == str(new_password).strip():
            return Response({'detail': 'Your new password cannot be identical to your initial temporary one-time password. Please choose a new secure password.'}, status=status.HTTP_400_BAD_REQUEST)

        user.set_password(new_password)
        user.must_change_password = False
        user.save()

        log_system_event(user, "USER_PASSWORD_CHANGED", level="AUDIT", details=f"User {user.username} updated password successfully.")
        
        serializer = UserSerializer(user)
        return Response({
            'detail': 'Password changed successfully!',
            'user': serializer.data
        })

class VerifyPasswordView(APIView):
    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        password = request.data.get('password')
        if not password:
            return Response({'detail': 'Password is required to unlock your session.'}, status=status.HTTP_400_BAD_REQUEST)

        user = getattr(request, '_force_auth_user', None) or (request.user if getattr(request, 'user', None) and request.user.is_authenticated else None)
        auth_header = request.headers.get('Authorization', '')
        if not user and auth_header.startswith('Bearer '):
            raw_token = auth_header.split(' ')[1]
            try:
                from rest_framework_simplejwt.tokens import UntypedToken
                validated_data = UntypedToken(raw_token)
                user_id = validated_data.get('user_id')
                if user_id:
                    user = User.objects.filter(id=user_id).first()
            except Exception:
                pass

        if not user:
            username = request.data.get('username') or request.data.get('email')
            if username:
                user = User.objects.filter(
                    models.Q(username__iexact=str(username).strip()) | 
                    models.Q(email__iexact=str(username).strip()) |
                    models.Q(reg_number__iexact=str(username).strip())
                ).first()

        if not user:
            return Response({'detail': 'User session could not be identified. Please log in again.', 'verified': False}, status=status.HTTP_401_UNAUTHORIZED)

        if not user.check_password(str(password).strip()):
            log_system_event(user, "IDLE_REAUTH_FAILED", level="WARNING", details="Failed idle re-authentication attempt.")
            return Response({'detail': 'Invalid password. Please enter your correct password.', 'verified': False}, status=status.HTTP_400_BAD_REQUEST)

        refresh = MyTokenObtainPairSerializer.get_token(user)
        log_system_event(user, "IDLE_REAUTH_SUCCESS", level="INFO", details=f"User {user.username} re-authenticated successfully after idle timeout.")
        return Response({
            'detail': 'Password verified successfully.',
            'verified': True,
            'tokens': {
                'refresh': str(refresh),
                'access': str(refresh.access_token)
            },
            'user': UserSerializer(user).data
        })

class ServerTimeView(APIView):
    """
    Returns live Ugandan Local Time (Africa/Kampala, UTC+3, EAT) and provides
    precise time comparison diagnostics against client device/system time.
    Used by clients to detect clock skew, identify wrong system time, and enforce strict assessment timing.
    """
    permission_classes = [permissions.AllowAny]

    def _diagnose_clock(self, now, local_now, client_ts_ms=None, client_tz=None, client_offset_mins=None):
        import datetime
        server_ts_ms = int(now.timestamp() * 1000)

        # Physical / Virtual Host server environment clock (Ubuntu production or Windows local)
        host_now = datetime.datetime.now().astimezone()
        host_tz_str = str(host_now.tzinfo) if host_now.tzinfo else 'UTC'
        host_offset_str = host_now.strftime('%z')
        host_offset_formatted = f"{host_offset_str[:3]}:{host_offset_str[3:]}" if len(host_offset_str) == 5 else '+03:00'
        try:
            host_offset_mins = int(host_now.utcoffset().total_seconds() / 60)
        except Exception:
            host_offset_mins = 180

        diagnosis = {
            'server_time': local_now.isoformat(),
            'server_time_eat': local_now.isoformat(),
            'server_time_utc': now.isoformat(),
            'iso_timestamp': local_now.isoformat(),
            'timestamp': int(local_now.timestamp()),
            'timestamp_ms': server_ts_ms,
            'timezone': 'Africa/Kampala',
            'tz_name': 'EAT',
            'utc_offset': '+03:00',
            'utc_offset_minutes': 180,
            'formatted': local_now.strftime('%A, %d %B %Y, %H:%M:%S EAT'),
            'date': local_now.strftime('%Y-%m-%d'),
            'time': local_now.strftime('%H:%M:%S'),
            # Explicit Ugandan / Kampala Time fields
            'ugandan_time': local_now.isoformat(),
            'kampala_time': local_now.isoformat(),
            'ugandan_time_formatted': local_now.strftime('%A, %d %B %Y, %H:%M:%S EAT'),
            'ugandan_date': local_now.strftime('%Y-%m-%d'),
            'ugandan_time_only': local_now.strftime('%H:%M:%S'),
            'ugandan_timezone': 'Africa/Kampala',
            'ugandan_tz_name': 'EAT',
            'ugandan_utc_offset': '+03:00',
            'ugandan_offset_minutes': 180,
            # Host Server specific details (Ubuntu production / Windows dev)
            'server_host_time': host_now.isoformat(),
            'server_host_timezone': host_tz_str,
            'server_host_offset': host_offset_formatted,
            'server_host_offset_minutes': host_offset_mins,
            'server_host_formatted': host_now.strftime('%A, %d %B %Y, %H:%M:%S'),
            'server_vs_ugandan_offset_minutes': 180 - host_offset_mins,
            'server_vs_ugandan_offset_hours': round((180 - host_offset_mins) / 60.0, 2),
        }

        if client_ts_ms is not None:
            try:
                client_ts_ms = float(client_ts_ms)
                drift_ms = round(client_ts_ms - server_ts_ms)
                drift_seconds = round(drift_ms / 1000.0, 3)
                abs_drift_sec = abs(drift_seconds)

                # Timezone difference (EAT is UTC+3 -> 180 mins)
                eat_offset_mins = 180
                tz_diff_mins = 0
                if client_offset_mins is not None:
                    try:
                        client_offset_mins = int(client_offset_mins)
                        tz_diff_mins = eat_offset_mins - client_offset_mins
                    except (ValueError, TypeError):
                        pass

                if abs_drift_sec > 60:
                    severity = 'critical'
                    status_title = 'Wrong System Clock Detected'
                    status_msg = f"Your device clock has a critical drift of {abs(round(drift_seconds / 60.0, 1))} minute(s) ({abs_drift_sec:.1f}s) {'ahead of' if drift_seconds > 0 else 'behind'} East Africa Time (EAT). Timed assessments and automatic submissions will fail or trigger prematurely. Please sync your device clock immediately."
                elif abs_drift_sec > 5:
                    severity = 'warning'
                    status_title = 'Moderate Clock Drift Detected'
                    status_msg = f"Your device clock differs from the CIU Server by {abs_drift_sec:.1f} seconds ({'ahead' if drift_seconds > 0 else 'behind'}). For seamless exam countdowns, enable automatic network time synchronization."
                elif tz_diff_mins != 0:
                    severity = 'notice'
                    diff_hours = round(tz_diff_mins / 60.0, 1)
                    status_title = 'Timezone Offset Notice'
                    status_msg = f"Your device is operating in a different timezone ({client_tz or 'Local'} with {abs(diff_hours)}h {'behind' if diff_hours > 0 else 'ahead of'} EAT). All exam schedules and deadlines are published strictly in Ugandan Time (EAT / UTC+3)."
                else:
                    severity = 'clean'
                    status_title = 'Clock Perfectly Synchronized'
                    status_msg = "Your device clock is accurately synchronized with the CIU Examination Server (EAT / UTC+3). No time conflicts detected."

                diagnosis['diagnostic'] = {
                    'client_timestamp_ms': client_ts_ms,
                    'server_timestamp_ms': server_ts_ms,
                    'drift_ms': drift_ms,
                    'drift_seconds': drift_seconds,
                    'drift_direction': 'ahead' if drift_seconds > 0.5 else ('behind' if drift_seconds < -0.5 else 'in_sync'),
                    'client_timezone': client_tz or 'Unknown',
                    'client_offset_minutes': client_offset_mins,
                    'eat_offset_minutes': eat_offset_mins,
                    'timezone_difference_minutes': tz_diff_mins,
                    'timezone_difference_hours': round(tz_diff_mins / 60.0, 2),
                    'is_skewed': abs_drift_sec > 30,
                    'is_wrong_time': abs_drift_sec > 60,
                    'severity': severity,
                    'status_title': status_title,
                    'status_message': status_msg,
                    # Explicit 3-way comparison between system, server, and ugandan time
                    'three_way_comparison': {
                        'system_vs_ugandan': {
                            'timezone_difference_minutes': tz_diff_mins,
                            'timezone_difference_hours': round(tz_diff_mins / 60.0, 2),
                            'is_same_timezone': tz_diff_mins == 0,
                            'status_description': 'Identical Timezone (EAT)' if tz_diff_mins == 0 else f"{abs(round(tz_diff_mins / 60.0, 1))}h {'behind' if tz_diff_mins > 0 else 'ahead of'} Kampala Time",
                        },
                        'server_vs_ugandan': {
                            'offset_difference_minutes': 180 - host_offset_mins,
                            'offset_difference_hours': round((180 - host_offset_mins) / 60.0, 2),
                            'host_timezone': host_tz_str,
                            'is_synchronized': True,
                        },
                        'system_vs_server': {
                            'drift_ms': drift_ms,
                            'drift_seconds': drift_seconds,
                            'drift_direction': 'ahead' if drift_seconds > 0.5 else ('behind' if drift_seconds < -0.5 else 'in_sync'),
                            'is_acceptable': abs_drift_sec <= 30,
                        }
                    }
                }
            except Exception as e:
                diagnosis['diagnostic_error'] = str(e)

        return diagnosis

    def get(self, request):
        now = timezone.now()
        local_now = timezone.localtime(now)
        client_ts_ms = request.query_params.get('client_timestamp_ms')
        if client_ts_ms is None:
            client_ts_ms = request.query_params.get('client_ts')
        client_tz = request.query_params.get('client_timezone')
        if client_tz is None:
            client_tz = request.query_params.get('client_tz')
        client_offset_mins = request.query_params.get('client_offset_minutes')
        if client_offset_mins is None:
            client_offset_mins = request.query_params.get('client_offset')
        diag = self._diagnose_clock(now, local_now, client_ts_ms, client_tz, client_offset_mins)
        return Response(diag)

    def post(self, request):
        now = timezone.now()
        local_now = timezone.localtime(now)
        client_ts_ms = request.data.get('client_timestamp_ms')
        if client_ts_ms is None:
            client_ts_ms = request.data.get('timestamp_ms')
        client_tz = request.data.get('client_timezone')
        if client_tz is None:
            client_tz = request.data.get('timezone')
        client_offset_mins = request.data.get('client_offset_minutes')
        if client_offset_mins is None:
            client_offset_mins = request.data.get('offset_minutes')
        diag = self._diagnose_clock(now, local_now, client_ts_ms, client_tz, client_offset_mins)
        return Response(diag)

def get_user_assigned_faculties(user):
    if not user or not user.is_authenticated:
        return Faculty.objects.none()
    if user.role in ['admin', 'platform_coordinator', 'registrar', 'dvc', 'vc']:
        return Faculty.objects.all()
    
    if hasattr(user, 'get_assigned_faculties_qs'):
        qs = user.get_assigned_faculties_qs()
        if qs.exists():
            return qs

    if user.role == 'lecturer':
        fac_ids = set()
        if user.faculty_id:
            fac_ids.add(user.faculty_id)
        fac_ids.update(user.assigned_faculties.values_list('id', flat=True))
        if not fac_ids:
            fac_ids.update(Faculty.objects.filter(
                models.Q(assigned_lecturers=user) |
                models.Q(courses__units__lecturers=user) |
                models.Q(courses__in=user.assigned_courses.all())
            ).values_list('id', flat=True))
        return Faculty.objects.filter(id__in=fac_ids).distinct()

    if user.role == 'student':
        facs = Faculty.objects.filter(
            models.Q(id=user.faculty_id) |
            models.Q(assigned_lecturers=user) |
            models.Q(courses__assigned_students=user) |
            models.Q(courses__applications__student=user, courses__applications__status='approved')
        ).distinct()
        if not facs.exists() and getattr(user, 'faculty', None):
            facs = Faculty.objects.filter(id=user.faculty.id)
        return facs

    if user.role in ['faculty_admin', 'faculty_secretary']:
        facs = Faculty.objects.filter(
            models.Q(id=user.faculty_id) |
            models.Q(secretary=user) |
            models.Q(id__in=user.assigned_faculties.values_list('id', flat=True))
        ).distinct()
        return facs

    facs = Faculty.objects.filter(
        models.Q(id=user.faculty_id) |
        models.Q(dean=user) |
        models.Q(secretary=user) |
        models.Q(assigned_lecturers=user)
    ).distinct()

    if not facs.exists() and getattr(user, 'faculty', None):
        facs = Faculty.objects.filter(id=user.faculty.id)

    return facs

def get_user_scoped_courses(user):
    if not user or not user.is_authenticated:
        return Course.objects.none()
    if user.role in ['admin', 'platform_coordinator', 'registrar', 'dvc', 'vc']:
        return Course.objects.all()
    if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
        assigned_facs = get_user_assigned_faculties(user)
        return Course.objects.filter(faculty__in=assigned_facs).distinct()
    if user.role == 'lecturer':
        assigned_course_ids = user.assigned_courses.values_list('id', flat=True)
        return Course.objects.filter(
            models.Q(units__lecturers=user) |
            models.Q(id__in=assigned_course_ids)
        ).distinct()
    if user.role == 'student':
        assigned = Course.objects.filter(
            models.Q(assigned_students=user) |
            models.Q(applications__student=user, applications__status='approved')
        ).distinct()
        if getattr(user, 'course_id', None):
            assigned = (assigned | Course.objects.filter(id=user.course_id)).distinct()
        if assigned.exists():
            return assigned
        if user.faculty_id:
            return Course.objects.filter(faculty_id=user.faculty_id).distinct()
        return Course.objects.none()
    return Course.objects.all()

def get_user_scoped_course_units(user):
    if not user or not user.is_authenticated:
        return CourseUnit.objects.none()
    if user.role in ['admin', 'platform_coordinator', 'registrar', 'dvc', 'vc']:
        return CourseUnit.objects.all()
    if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
        assigned_facs = get_user_assigned_faculties(user)
        return CourseUnit.objects.filter(course__faculty__in=assigned_facs).distinct()
    if user.role == 'lecturer':
        assigned_course_ids = user.assigned_courses.values_list('id', flat=True)
        return CourseUnit.objects.filter(
            models.Q(lecturers=user) |
            models.Q(course__id__in=assigned_course_ids)
        ).distinct()
    if user.role == 'student':
        student_courses = get_user_scoped_courses(user)
        student_year = getattr(user, 'year_of_study', 1) or 1
        student_sem = getattr(user, 'semester', 1) or 1
        return CourseUnit.objects.filter(course__in=student_courses).filter(
            models.Q(year_of_study=student_year) | models.Q(year_of_study=0)
        ).filter(
            models.Q(semester=student_sem) | models.Q(semester=0)
        ).distinct()
    return CourseUnit.objects.all()

class DashboardOverviewView(APIView):
    """
    High-performance pre-aggregated overview endpoint.
    Eliminates multi-endpoint waterfalls for users with large datasets by computing
    counts and stats directly via database queries and returning top recent items.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        user = request.user
        assigned_facs = get_user_assigned_faculties(user)

        # Scoped Courses and Course Units
        courses_qs = get_user_scoped_courses(user)
        course_units_qs = get_user_scoped_course_units(user)
        course_units_count = course_units_qs.count()

        # Scoped Exams
        if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            exams_qs = Exam.objects.filter(
                models.Q(course__faculty__in=assigned_facs) | models.Q(course_unit__course__faculty__in=assigned_facs)
            ).distinct()
        elif user.role == 'student':
            student_courses = courses_qs
            student_year = getattr(user, 'year_of_study', 1) or 1
            student_sem = getattr(user, 'semester', 1) or 1
            student_acad = getattr(user, 'academic_year', '2026/2027') or '2026/2027'
            exams_qs = Exam.objects.filter(
                models.Q(is_active=True) | models.Q(is_published=True)
            ).filter(
                models.Q(course__in=student_courses) |
                models.Q(additional_courses__in=student_courses) |
                models.Q(additional_course_units__course__in=student_courses)
            ).filter(
                models.Q(year_of_study=student_year) | models.Q(year_of_study=0) |
                models.Q(course_unit__year_of_study=student_year) |
                models.Q(additional_course_units__year_of_study=student_year)
            ).filter(
                models.Q(semester=student_sem) | models.Q(semester=0) |
                models.Q(course_unit__semester=student_sem) |
                models.Q(additional_course_units__semester=student_sem)
            ).filter(
                models.Q(academic_year__iexact=student_acad) | models.Q(academic_year__isnull=True) | models.Q(academic_year__iexact='All') | models.Q(academic_year='')
            ).filter(
                models.Q(is_special=False) | models.Q(special_students=user)
            ).distinct()
        elif user.role == 'lecturer':
            assigned_course_ids = user.assigned_courses.values_list('id', flat=True)
            exams_qs = Exam.objects.filter(
                models.Q(lecturer=user) |
                models.Q(course_unit__lecturers=user) |
                models.Q(additional_course_units__lecturers=user) |
                models.Q(course__id__in=assigned_course_ids) |
                models.Q(additional_courses__id__in=assigned_course_ids)
            ).distinct()
        else:
            exams_qs = Exam.objects.all()

        # Scoped Tests
        if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            tests_qs = Test.objects.filter(
                models.Q(course__faculty__in=assigned_facs) | models.Q(course_unit__course__faculty__in=assigned_facs)
            ).distinct()
        elif user.role == 'student':
            student_courses = courses_qs
            student_year = getattr(user, 'year_of_study', 1) or 1
            student_sem = getattr(user, 'semester', 1) or 1
            student_acad = getattr(user, 'academic_year', '2026/2027') or '2026/2027'
            tests_qs = Test.objects.filter(
                is_published=True
            ).filter(
                models.Q(course__in=student_courses) |
                models.Q(additional_courses__in=student_courses) |
                models.Q(additional_course_units__course__in=student_courses)
            ).filter(
                models.Q(year_of_study=student_year) | models.Q(year_of_study=0) |
                models.Q(course_unit__year_of_study=student_year) |
                models.Q(additional_course_units__year_of_study=student_year)
            ).filter(
                models.Q(semester=student_sem) | models.Q(semester=0) |
                models.Q(course_unit__semester=student_sem) |
                models.Q(additional_course_units__semester=student_sem)
            ).filter(
                models.Q(academic_year__iexact=student_acad) | models.Q(academic_year__isnull=True) | models.Q(academic_year__iexact='All') | models.Q(academic_year='')
            ).filter(
                models.Q(is_special=False) | models.Q(special_students=user)
            ).distinct()
        elif user.role == 'lecturer':
            assigned_course_ids = user.assigned_courses.values_list('id', flat=True)
            tests_qs = Test.objects.filter(
                models.Q(lecturer=user) |
                models.Q(course_unit__lecturers=user) |
                models.Q(additional_course_units__lecturers=user) |
                models.Q(course__id__in=assigned_course_ids) |
                models.Q(additional_courses__id__in=assigned_course_ids)
            ).distinct()
        else:
            tests_qs = Test.objects.all()

        # Timetables
        if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            class_tt_qs = ClassTimetable.objects.filter(course__faculty__in=assigned_facs).distinct()
            exam_tt_qs = ExamTimetable.objects.filter(course__faculty__in=assigned_facs).distinct()
        elif user.role == 'student':
            class_tt_qs = ClassTimetable.objects.filter(course__in=courses_qs).distinct()
            exam_tt_qs = ExamTimetable.objects.filter(course__in=courses_qs).distinct()
        elif user.role == 'lecturer':
            class_tt_qs = ClassTimetable.objects.filter(
                models.Q(course_unit__lecturers=user) | models.Q(course__faculty__in=assigned_facs)
            ).distinct()
            exam_tt_qs = ExamTimetable.objects.filter(
                models.Q(course_unit__lecturers=user) | models.Q(course__faculty__in=assigned_facs)
            ).distinct()
        else:
            class_tt_qs = ClassTimetable.objects.all()
            exam_tt_qs = ExamTimetable.objects.all()

        # Database counts
        courses_count = courses_qs.count()
        exams_count = exams_qs.count()
        tests_count = tests_qs.count()
        class_tt_count = class_tt_qs.count()
        exam_tt_count = exam_tt_qs.count()
        sessions_count = AttendanceSession.objects.filter(lecturer=user).count() if user.role == 'lecturer' else AttendanceSession.objects.count()

        users_count = 0
        invites_count = 0
        if user.role in ['admin', 'platform_coordinator']:
            users_count = User.objects.count()
            invites_count = Invitation.objects.count()

        # User Assigned Faculties Details (from DB)
        db_facs = list(user.assigned_faculties.all())
        if not db_facs and user.faculty:
            db_facs = [user.faculty]
        if not db_facs and user.role in ['admin', 'platform_coordinator', 'registrar', 'dvc', 'vc']:
            db_facs = list(Faculty.objects.all())
        if not db_facs:
            db_facs = list(assigned_facs)
        user_facs = [{'id': f.id, 'code': f.code, 'name': f.name} for f in db_facs]

        # Faculty Stats
        faculty_stats = []
        for fac in user_facs:
            f_id = fac.get('id')
            f_code = fac.get('code')
            fac_courses = Course.objects.filter(models.Q(faculty_id=f_id) | models.Q(faculty__code=f_code))
            fac_c_count = fac_courses.count()
            fac_exams_count = Exam.objects.filter(models.Q(course__in=fac_courses) | models.Q(course_unit__course__in=fac_courses)).count()
            fac_tests_count = Test.objects.filter(models.Q(course__in=fac_courses) | models.Q(course_unit__course__in=fac_courses)).count()
            faculty_stats.append({
                'id': f_id,
                'code': f_code,
                'name': fac.get('name'),
                'coursesCount': fac_c_count,
                'examsCount': fac_exams_count,
                'testsCount': fac_tests_count,
                'totalAssessments': fac_exams_count + fac_tests_count
            })

        # Top 3 recent items
        recent_exams = ExamSerializer(exams_qs.order_by('-created_at')[:3], many=True, context={'request': request}).data
        recent_class_tt = ClassTimetableSerializer(class_tt_qs.order_by('-id')[:3], many=True).data
        recent_exam_tt = ExamTimetableSerializer(exam_tt_qs.order_by('-id')[:3], many=True).data

        stats_payload = {
            'courses': courses_count,
            'courseUnits': course_units_count,
            'exams': exams_count,
            'tests': tests_count,
            'classTimetables': class_tt_count,
            'examTimetables': exam_tt_count,
            'users': users_count,
            'invites': invites_count,
            'sessions': sessions_count,
            'enrolled_courses_count': courses_count,
            'enrolled_course_units_count': course_units_count,
        }
        if user.role == 'student':
            completed_ex = ExamAttempt.objects.filter(student=user, completed_at__isnull=False).count()
            completed_ts = TestAttempt.objects.filter(student=user, completed_at__isnull=False).count()
            stats_payload.update({
                'completed_exams_count': completed_ex,
                'pending_exams_count': max(0, exams_count - completed_ex),
                'completed_tests_count': completed_ts,
                'pending_tests_count': max(0, tests_count - completed_ts),
            })

        return Response({
            'stats': stats_payload,
            'assigned_faculties': user_facs,
            'faculty_stats': faculty_stats,
            'recent_exams': recent_exams,
            'recent_class_timetables': recent_class_tt,
            'recent_exam_timetables': recent_exam_tt
        })


def clean_sheet_cell(val):
    if val is None:
        return ''
    if isinstance(val, float) and val.is_integer():
        return str(int(val))
    return str(val).strip()

def generate_excel_response(filename, headers, sample_rows, sheet_title="Template"):
    import openpyxl
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.utils import get_column_letter
    import io

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = sheet_title
    if hasattr(ws, 'views') and len(ws.views.sheetView) > 0:
        ws.views.sheetView[0].showGridLines = True

    header_font = Font(name="Segoe UI", size=11, bold=True, color="FFFFFF")
    header_fill = PatternFill(start_color="1B4D3E", end_color="1B4D3E", fill_type="solid") # CIU Deep Forest Green
    header_align = Alignment(horizontal="center", vertical="center", wrap_text=True)
    
    cell_font = Font(name="Segoe UI", size=10)
    thin_border = Border(
        left=Side(style='thin', color='D0D7DE'),
        right=Side(style='thin', color='D0D7DE'),
        top=Side(style='thin', color='D0D7DE'),
        bottom=Side(style='thin', color='D0D7DE')
    )

    ws.append(headers)
    for cell in ws[1]:
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = header_align
        cell.border = thin_border
    ws.row_dimensions[1].height = 28

    for row_idx, row_data in enumerate(sample_rows, start=2):
        ws.append(row_data)
        ws.row_dimensions[row_idx].height = 20
        for cell in ws[row_idx]:
            cell.font = cell_font
            cell.border = thin_border
            cell.alignment = Alignment(vertical="center")

    for col in ws.columns:
        max_len = 0
        col_letter = get_column_letter(col[0].column)
        for cell in col:
            val_str = str(cell.value or '')
            max_len = max(max_len, len(val_str))
        ws.column_dimensions[col_letter].width = max(max_len + 5, 15)

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)

    response = HttpResponse(
        output.getvalue(),
        content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    return response

def generate_csv_response(filename, headers, sample_rows):
    response = HttpResponse(content_type='text/csv; charset=utf-8')
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    writer = csv.writer(response)
    writer.writerow(headers)
    for r in sample_rows:
        writer.writerow(r)
    return response

def parse_tabular_file(uploaded_file=None, raw_content=None):
    """
    Universally parses Excel (.xlsx, .xls) and CSV files or raw CSV text into a list of row dicts.
    Handles multiple sheets, trailing empty cells/rows, encoding variations, and header formatting.
    """
    rows = []
    if uploaded_file:
        file_bytes = uploaded_file.read()
        filename = getattr(uploaded_file, 'name', '').lower()
        is_excel = False

        # Attempt modern Excel (.xlsx) with openpyxl
        if filename.endswith('.xlsx') or file_bytes.startswith(b'PK\x03\x04'):
            is_excel = True
            try:
                import openpyxl
                import io
                wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
                for ws in wb.worksheets:
                    iter_rows = list(ws.iter_rows(values_only=True))
                    if not iter_rows:
                        continue
                    headers = [re.sub(r'[\s_]+', ' ', str(c or '').strip().lower().replace('.', '')) for c in iter_rows[0]]
                    for row_data in iter_rows[1:]:
                        row_vals = [clean_sheet_cell(c) for c in row_data]
                        if not any(row_vals):
                            continue
                        row_dict = {headers[i]: row_vals[i] for i in range(min(len(headers), len(row_vals))) if headers[i]}
                        if row_dict:
                            rows.append(row_dict)
            except Exception:
                try:
                    import xlrd
                    wb = xlrd.open_workbook(file_contents=file_bytes)
                    for sheet_name in wb.sheet_names():
                        ws = wb.sheet_by_name(sheet_name)
                        if ws.nrows < 2:
                            continue
                        headers = [re.sub(r'[\s_]+', ' ', str(cell).strip().lower().replace('.', '')) for cell in ws.row_values(0)]
                        for r_idx in range(1, ws.nrows):
                            row_vals = [clean_sheet_cell(c) for c in ws.row_values(r_idx)]
                            if not any(row_vals):
                                continue
                            row_dict = {headers[i]: row_vals[i] for i in range(min(len(headers), len(row_vals))) if headers[i]}
                            if row_dict:
                                rows.append(row_dict)
                except Exception:
                    pass

        # Attempt legacy Excel (.xls) with xlrd
        elif filename.endswith('.xls') or file_bytes.startswith(b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'):
            is_excel = True
            try:
                import xlrd
                wb = xlrd.open_workbook(file_contents=file_bytes)
                for sheet_name in wb.sheet_names():
                    ws = wb.sheet_by_name(sheet_name)
                    if ws.nrows < 2:
                        continue
                    headers = [re.sub(r'[\s_]+', ' ', str(cell).strip().lower().replace('.', '')) for cell in ws.row_values(0)]
                    for r_idx in range(1, ws.nrows):
                        row_vals = [clean_sheet_cell(c) for c in ws.row_values(r_idx)]
                        if not any(row_vals):
                            continue
                        row_dict = {headers[i]: row_vals[i] for i in range(min(len(headers), len(row_vals))) if headers[i]}
                        if row_dict:
                            rows.append(row_dict)
            except Exception:
                try:
                    import openpyxl
                    import io
                    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
                    for ws in wb.worksheets:
                        iter_rows = list(ws.iter_rows(values_only=True))
                        if not iter_rows:
                            continue
                        headers = [re.sub(r'[\s_]+', ' ', str(c or '').strip().lower().replace('.', '')) for c in iter_rows[0]]
                        for row_data in iter_rows[1:]:
                            row_vals = [clean_sheet_cell(c) for c in row_data]
                            if not any(row_vals):
                                continue
                            row_dict = {headers[i]: row_vals[i] for i in range(min(len(headers), len(row_vals))) if headers[i]}
                            if row_dict:
                                rows.append(row_dict)
                except Exception:
                    pass

        # If not parsed as Excel or failed, parse as CSV
        if not rows and not is_excel:
            text_str = None
            for enc in ['utf-8-sig', 'utf-8', 'latin-1', 'cp1252', 'iso-8859-1']:
                try:
                    text_str = file_bytes.decode(enc)
                    break
                except UnicodeDecodeError:
                    continue
            if text_str is None:
                text_str = file_bytes.decode('utf-8', errors='ignore')

            import io
            reader = csv.reader(io.StringIO(text_str))
            header = None
            for r in reader:
                if not r or not any(str(c).strip() for c in r):
                    continue
                if header is None:
                    header = [re.sub(r'[\s_]+', ' ', c.strip().lower().replace('.', '')) for c in r]
                    continue
                row_dict = {header[i]: clean_sheet_cell(r[i]) for i in range(min(len(header), len(r))) if header[i]}
                if row_dict:
                    rows.append(row_dict)

    elif raw_content:
        import io
        reader = csv.reader(io.StringIO(str(raw_content)))
        header = None
        for r in reader:
            if not r or not any(str(c).strip() for c in r):
                continue
            if header is None:
                header = [re.sub(r'[\s_]+', ' ', c.strip().lower().replace('.', '')) for c in r]
                continue
            row_dict = {header[i]: clean_sheet_cell(r[i]) for i in range(min(len(header), len(r))) if header[i]}
            if row_dict:
                rows.append(row_dict)

    return rows

VALID_MONTH_INTAKES = [
    'January Intake', 'February Intake', 'March Intake', 'April Intake',
    'May Intake', 'June Intake', 'July Intake', 'August Intake',
    'September Intake', 'October Intake', 'November Intake', 'December Intake'
]

def normalize_intake(intake_str):
    if not intake_str:
        return 'August Intake'
    raw = str(intake_str).strip()
    raw_lower = raw.lower()
    for month_intake in VALID_MONTH_INTAKES:
        month_name = month_intake.split()[0].lower()
        if month_name in raw_lower or month_intake.lower() == raw_lower:
            return month_intake
    return raw

def normalize_gender(gender_str):
    if not gender_str:
        return 'other'
    g = str(gender_str).strip().lower()
    if g in ['m', 'male', 'man', 'boy']:
        return 'male'
    if g in ['f', 'female', 'woman', 'girl']:
        return 'female'
    return 'other'

# 4. System Admin User Management ViewSet
class AdminUserViewSet(viewsets.ModelViewSet):
    serializer_class = AdminUserSerializer

    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.IsAuthenticated()]
        if self.action in ['promote_class', 'promote_students']:
            return [permissions.IsAuthenticated(), (IsAdmin | IsPlatformCoordinator | IsLecturer | IsFacultyAdmin | IsDean)()]
        if self.action in ['sample_student_file', 'sample_staff_file', 'sample_allocation_csv', 'sample_student_csv', 'sample_student_excel', 'sample_staff_csv', 'sample_staff_excel']:
            return [permissions.AllowAny()]
        if self.action in ['upload_students', 'bulk_allocate_csv', 'onboard_single_student']:
            return [permissions.IsAuthenticated(), (IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsRegistrar)()]
        if self.action in ['toggle_suspend', 'bulk_suspend']:
            return [permissions.IsAuthenticated(), IsStrictSystemAdmin()]
        if self.action in ['bulk_onboard_staff', 'onboard_single_staff']:
            return [permissions.IsAuthenticated(), (IsAdmin | IsPlatformCoordinator)()]
        if self.action in ['ciu_cleared_students', 'sync_clearance']:
            return [permissions.IsAuthenticated(), (IsAdmin | IsPlatformCoordinator | IsAccountsPersonnel)()]
        return [permissions.IsAuthenticated(), (IsAdmin | IsPlatformCoordinator)()]

    def perform_content_negotiation(self, request, force=False):
        if self.action in ['sample_student_file', 'sample_staff_file', 'sample_allocation_csv', 'sample_student_csv', 'sample_student_excel', 'sample_staff_csv', 'sample_staff_excel']:
            from rest_framework.renderers import JSONRenderer
            return (JSONRenderer(), 'application/json')
        return super().perform_content_negotiation(request, force=force)

    def get_queryset(self):
        user = self.request.user
        qs = User.objects.all().select_related('faculty').prefetch_related('assigned_faculties', 'assigned_courses__faculty', 'assigned_course_units__course__faculty').order_by('-date_joined')
        role_param = self.request.query_params.get('role')
        if role_param:
            qs = qs.filter(role=role_param)

        gender_param = self.request.query_params.get('gender')
        if gender_param and gender_param not in ['All', 'ALL']:
            qs = qs.filter(gender__iexact=gender_param.strip())

        year_param = self.request.query_params.get('year_of_study') or self.request.query_params.get('year')
        if year_param and year_param not in ['All', 'ALL']:
            try:
                qs = qs.filter(year_of_study=int(year_param))
            except (ValueError, TypeError):
                pass

        semester_param = self.request.query_params.get('semester') or self.request.query_params.get('sem')
        if semester_param and semester_param not in ['All', 'ALL']:
            try:
                qs = qs.filter(semester=int(semester_param))
            except (ValueError, TypeError):
                pass

        acad_param = self.request.query_params.get('academic_year') or self.request.query_params.get('acad_year') or self.request.query_params.get('acad')
        if acad_param and acad_param not in ['All', 'ALL']:
            qs = qs.filter(academic_year__iexact=acad_param.strip())

        clearance_param = self.request.query_params.get('clearance_level') or self.request.query_params.get('clearance') or self.request.query_params.get('tuition_level')
        if clearance_param and clearance_param not in ['All', 'ALL']:
            val = str(clearance_param).strip().lower().replace('%', '')
            if val in ['0', 'barred', 'uncleared']:
                qs = qs.filter(tuition_paid_percentage__lt=50.0)
            elif val in ['50', 'tests']:
                qs = qs.filter(tuition_paid_percentage__gte=50.0, tuition_paid_percentage__lt=100.0)
            elif val in ['100', 'cleared', 'exams']:
                qs = qs.filter(tuition_paid_percentage__gte=100.0)

        entry_year_param = self.request.query_params.get('entry_year')
        if entry_year_param and entry_year_param != 'All':
            try:
                qs = qs.filter(entry_year=int(entry_year_param))
            except (ValueError, TypeError):
                pass

        intake_param = self.request.query_params.get('intake')
        if intake_param and intake_param not in ['All', 'ALL']:
            norm_intake = normalize_intake(intake_param)
            qs = qs.filter(models.Q(intake__iexact=intake_param.strip()) | models.Q(intake__iexact=norm_intake))

        faculty_param = self.request.query_params.get('faculty')
        if faculty_param and faculty_param != 'All':
            if str(faculty_param).isdigit():
                f_id = int(faculty_param)
                qs = qs.filter(models.Q(faculty_id=f_id) | models.Q(assigned_faculties__id=f_id)).distinct()
            else:
                qs = qs.filter(models.Q(faculty__code__iexact=faculty_param.strip()) | models.Q(assigned_faculties__code__iexact=faculty_param.strip())).distinct()

        # Filter users/lecturers by name, username (e.g. CIU006), email, or reg_number
        search_param = (
            self.request.query_params.get('search') or
            self.request.query_params.get('q') or
            self.request.query_params.get('username') or
            self.request.query_params.get('name')
        )
        if search_param and str(search_param).strip():
            s_val = str(search_param).strip()
            qs = qs.filter(
                models.Q(username__icontains=s_val) |
                models.Q(first_name__icontains=s_val) |
                models.Q(last_name__icontains=s_val) |
                models.Q(email__icontains=s_val) |
                models.Q(reg_number__icontains=s_val)
            ).distinct()

        course_param = self.request.query_params.get('course') or self.request.query_params.get('course_id')
        if course_param and str(course_param).strip() and str(course_param).strip() != 'All':
            c_val = str(course_param).strip()
            if c_val.isdigit():
                course_filter = (
                    models.Q(assigned_courses__id=int(c_val)) |
                    models.Q(course_applications__course_id=int(c_val), course_applications__status='approved') |
                    models.Q(assigned_course_units__course_id=int(c_val))
                )
            else:
                course_filter = (
                    models.Q(assigned_courses__code__iexact=c_val) |
                    models.Q(course_applications__course__code__iexact=c_val, course_applications__status='approved') |
                    models.Q(assigned_course_units__course__code__iexact=c_val)
                )
            qs = qs.filter(course_filter).distinct()

        if user.role == 'student':
            student_fac = user.faculty
            assigned_courses_qs = Course.objects.filter(
                models.Q(assigned_students=user) |
                models.Q(applications__student=user, applications__status='approved')
            ).distinct()
            if assigned_courses_qs.exists():
                student_courses = assigned_courses_qs
            elif student_fac:
                student_courses = Course.objects.filter(faculty=student_fac).distinct()
            else:
                student_courses = Course.objects.none()

            student_scope = (
                models.Q(role='lecturer', assigned_course_units__course__in=student_courses) |
                (models.Q(role='lecturer', faculty=student_fac) if student_fac else models.Q()) |
                (models.Q(role__in=['dean', 'faculty_admin', 'faculty_secretary'], managed_faculties=student_fac) if student_fac else models.Q()) |
                (models.Q(role__in=['dean', 'faculty_admin', 'faculty_secretary'], administered_faculties=student_fac) if student_fac else models.Q()) |
                (models.Q(role__in=['dean', 'faculty_admin', 'faculty_secretary'], faculty=student_fac) if student_fac else models.Q())
            )
            qs = qs.filter(student_scope)

            if role_param:
                if role_param == 'lecturer':
                    qs = qs.filter(
                        models.Q(role='lecturer'),
                        models.Q(assigned_course_units__course__in=student_courses) | (models.Q(faculty=student_fac) if student_fac else models.Q())
                    )
                elif role_param == 'dean':
                    if not student_fac:
                        return User.objects.none()
                    qs = qs.filter(
                        role='dean'
                    ).filter(
                        models.Q(managed_faculties=student_fac) | models.Q(faculty=student_fac)
                    )
                elif role_param in ['faculty_admin', 'faculty_secretary']:
                    if not student_fac:
                        return User.objects.none()
                    qs = qs.filter(
                        role__in=['faculty_admin', 'faculty_secretary']
                    ).filter(
                        models.Q(administered_faculties=student_fac) | models.Q(faculty=student_fac)
                    )
                elif role_param == 'student':
                    qs = qs.filter(id=user.id)
                else:
                    return User.objects.none()

            return qs.distinct().order_by('-date_joined')
        elif user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            return qs.filter(
                models.Q(faculty__in=assigned_facs) |
                models.Q(assigned_courses__faculty__in=assigned_facs) |
                models.Q(assigned_course_units__course__faculty__in=assigned_facs)
            ).distinct().order_by('-date_joined')
        elif user.role == 'lecturer':
            assigned_courses = Course.objects.filter(
                models.Q(units__lecturers=user) | (models.Q(faculty=user.faculty) if user.faculty else models.Q())
            ).distinct()
            lec_scope = (
                models.Q(assigned_courses__in=assigned_courses) |
                models.Q(course_applications__course__in=assigned_courses, course_applications__status='approved') |
                models.Q(assigned_course_units__course__in=assigned_courses) |
                (models.Q(faculty=user.faculty) if user.faculty else models.Q()) |
                models.Q(id=user.id)
            )
            return qs.filter(lec_scope).distinct().order_by('-date_joined')
        return qs

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        page = self.paginate_queryset(queryset)
        target_users = page if page is not None else list(queryset)
        batch_preload_clearance(target_users)
        if page is not None:
            serializer = self.get_serializer(target_users, many=True)
            return self.get_paginated_response(serializer.data)
        serializer = self.get_serializer(target_users, many=True)
        return Response(serializer.data)

    def perform_create(self, serializer):
        user_obj = serializer.save()
        raw_pass = self.request.data.get('password') or self.request.data.get('new_password')
        if raw_pass:
            user_obj.set_password(str(raw_pass).strip())
            user_obj.must_change_password = True
            user_obj.save()

    def perform_update(self, serializer):
        user_obj = serializer.save()
        raw_pass = self.request.data.get('password') or self.request.data.get('new_password')
        if raw_pass:
            user_obj.set_password(str(raw_pass).strip())
            user_obj.save()

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsAccountsPersonnel])
    def sync_clearance(self, request):
        # Strictly lock academic year to current year (2026/2027)
        acad = '2026/2027'
        sem_raw = str(request.data.get('sem') or request.query_params.get('sem') or 'both').strip().lower()

        if sem_raw in ['both', 'all', '1,2', '1 and 2']:
            exams_s1 = fetch_external_cleared_students(examtype="EXAMS", acad=acad, sem="1", force_refresh=True) or []
            exams_s2 = fetch_external_cleared_students(examtype="EXAMS", acad=acad, sem="2", force_refresh=True) or []
            exams_list = (exams_s1 if isinstance(exams_s1, list) else []) + (exams_s2 if isinstance(exams_s2, list) else [])

            tests_s1 = fetch_external_cleared_students(examtype="TESTS", acad=acad, sem="1", force_refresh=True) or []
            tests_s2 = fetch_external_cleared_students(examtype="TESTS", acad=acad, sem="2", force_refresh=True) or []
            tests_list = (tests_s1 if isinstance(tests_s1, list) else []) + (tests_s2 if isinstance(tests_s2, list) else [])
            sem_label = "Both Semesters (1 & 2)"
            eval_sem = "both"
        elif '2' in sem_raw:
            exams_list = fetch_external_cleared_students(examtype="EXAMS", acad=acad, sem="2", force_refresh=True)
            tests_list = fetch_external_cleared_students(examtype="TESTS", acad=acad, sem="2", force_refresh=True)
            sem_label = "Semester 2"
            eval_sem = "2"
        else:
            exams_list = fetch_external_cleared_students(examtype="EXAMS", acad=acad, sem="1", force_refresh=True)
            tests_list = fetch_external_cleared_students(examtype="TESTS", acad=acad, sem="1", force_refresh=True)
            sem_label = "Semester 1"
            eval_sem = "1"

        if exams_list is None and tests_list is None:
            return Response({'detail': f'Failed to connect to CIU Cleared Students API endpoint for Academic Year {acad} ({sem_label}).'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        
        preloaded = {
            'exams': exams_list or [],
            'tests': tests_list or []
        }

        updated_exams_count = 0
        updated_tests_count = 0
        active_temp_count = 0
        barred_count = 0

        manual_cleared_count = 0
        students = User.objects.filter(role='student')
        for student in students:
            clearance = check_student_clearance(student, preloaded_api_data=preloaded, acad=acad, sem=eval_sem)
            if clearance['is_temp_cleared']:
                active_temp_count += 1
            elif clearance.get('is_api_exam_cleared'):
                student.tuition_paid_percentage = 100.0
                student.save()
                updated_exams_count += 1
            elif clearance.get('is_api_test_cleared'):
                student.tuition_paid_percentage = max(50.0, float(student.tuition_paid_percentage or 0.0))
                student.save()
                updated_tests_count += 1
            elif float(student.tuition_paid_percentage or 0.0) >= 50.0:
                manual_cleared_count += 1
            else:
                barred_count += 1

        msg = f"Successfully synced live CIU EXAMS (100%) & TESTS (50%) APIs for Academic Year {acad} ({sem_label})! {updated_exams_count} cleared for 100% (Exams & Tests), {updated_tests_count} cleared for 50% (Tests only), {active_temp_count} temporary overrides, {manual_cleared_count} manual clearances preserved."
        log_system_event(request.user, "STUDENT_CLEARANCE_SYNC_SUCCESS", level="AUDIT", details=msg)
        return Response({
            'detail': msg,
            'academic_year': acad,
            'semester': sem_raw,
            'semester_label': sem_label,
            'total_students': students.count(),
            'api_exams_cleared': updated_exams_count,
            'api_tests_cleared': updated_tests_count,
            'api_cleared': updated_exams_count + updated_tests_count,
            'temp_cleared': active_temp_count,
            'manual_cleared': manual_cleared_count,
            'barred_count': barred_count
        })

    def create(self, request, *args, **kwargs):
        if request.user.role == 'platform_coordinator' and request.data.get('role') == 'admin':
            return Response(
                {'detail': 'Platform Coordinators cannot create System Administrator accounts.'},
                status=status.HTTP_403_FORBIDDEN
            )
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        user_obj = self.get_object()
        is_coordinator = request.user.role == 'platform_coordinator'
        is_target_admin = (
            user_obj.role == 'admin' or
            getattr(user_obj, 'is_superuser', False) or
            user_obj.username.lower() == 'admin'
        )

        # Platform Coordinator cannot edit or modify System Admin accounts or credentials
        if is_coordinator and is_target_admin:
            return Response(
                {'detail': 'Platform Coordinators cannot edit or modify System Administrator accounts or credentials.'},
                status=status.HTTP_403_FORBIDDEN
            )

        # Platform Coordinator cannot elevate any user to admin
        if is_coordinator and request.data.get('role') == 'admin':
            return Response(
                {'detail': 'Platform Coordinators cannot assign or elevate accounts to System Administrator.'},
                status=status.HTTP_403_FORBIDDEN
            )

        response = super().update(request, *args, **kwargs)

        # If a new password was provided in payload, ensure it is saved
        raw_pass = request.data.get('password') or request.data.get('new_password')
        if raw_pass and str(raw_pass).strip():
            user_obj.refresh_from_db()
            user_obj.set_password(str(raw_pass).strip())
            user_obj.save()
            log_system_event(request.user, "ADMIN_USER_PASSWORD_UPDATED", level="AUDIT", details=f"Password updated for user {user_obj.username}.")

        log_system_event(request.user, "USER_UPDATE_SUCCESS", level="AUDIT", details=f"User {user_obj.username} profile updated by {request.user.username}.")
        return response

    def partial_update(self, request, *args, **kwargs):
        kwargs['partial'] = True
        return self.update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        user_obj = self.get_object()
        if request.user.id == user_obj.id:
            return Response(
                {'detail': 'You cannot delete your own active administrator account.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        is_target_admin = (
            user_obj.role == 'admin' or
            getattr(user_obj, 'is_superuser', False) or
            user_obj.username.lower() == 'admin'
        )
        if request.user.role == 'platform_coordinator' and is_target_admin:
            return Response(
                {'detail': 'Platform Coordinators cannot delete System Administrator accounts.'},
                status=status.HTTP_403_FORBIDDEN
            )

        username = user_obj.username
        role = user_obj.role
        user_obj.delete()
        log_system_event(request.user, "USER_DELETE_SUCCESS", level="AUDIT", details=f"{request.user.username} deleted user account {username} ({role}).")
        return Response({'detail': f'User account {username} deleted successfully.'}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsPlatformCoordinator)])
    def reset_password(self, request, pk=None):
        user_obj = self.get_object()
        is_target_admin = (
            user_obj.role == 'admin' or
            getattr(user_obj, 'is_superuser', False) or
            user_obj.username.lower() == 'admin'
        )
        if request.user.role == 'platform_coordinator' and is_target_admin:
            return Response(
                {'detail': 'Platform Coordinators cannot reset System Administrator password.'},
                status=status.HTTP_403_FORBIDDEN
            )
        new_password = (request.data.get('new_password') or request.data.get('password') or '').strip()
        if not new_password:
            return Response({'detail': 'New password parameter is required.'}, status=status.HTTP_400_BAD_REQUEST)
        user_obj.set_password(new_password)
        user_obj.must_change_password = True
        user_obj.save()
        log_system_event(request.user, f"Admin Password Reset for user: {user_obj.username} ({user_obj.role})", level="INFO")
        return Response({
            'detail': f"Password for {user_obj.username} has been reset successfully.",
            'username': user_obj.username,
            'new_password': new_password
        })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsPlatformCoordinator)])
    def bulk_delete(self, request):
        user_ids = request.data.get('user_ids', [])
        if not user_ids or not isinstance(user_ids, list):
            return Response({'detail': 'Please provide a non-empty list of user_ids to delete.'}, status=status.HTTP_400_BAD_REQUEST)
        
        user_ids = [uid for uid in user_ids if uid != request.user.id]
        qs = User.objects.filter(id__in=user_ids)
        if request.user.role == 'platform_coordinator':
            qs = qs.exclude(models.Q(role='admin') | models.Q(is_superuser=True) | models.Q(username__iexact='admin'))
        deleted_count, _ = qs.delete()
        log_system_event(request.user, "BULK_USER_DELETE_SUCCESS", level="AUDIT", details=f"{request.user.username} deleted {deleted_count} user accounts in bulk.")
        return Response({
            'detail': f'Successfully deleted {deleted_count} selected user accounts.',
            'count': deleted_count
        })

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsStrictSystemAdmin])
    def toggle_suspend(self, request, pk=None):
        user_obj = self.get_object()
        if request.user.id == user_obj.id:
            return Response({'detail': 'You cannot suspend your own active administrator account.'}, status=status.HTTP_400_BAD_REQUEST)
        
        action_type = request.data.get('action') # 'suspend', 'unsuspend', or None (toggle)
        if action_type == 'suspend':
            user_obj.is_active = False
        elif action_type == 'unsuspend':
            user_obj.is_active = True
        else:
            user_obj.is_active = not user_obj.is_active
        user_obj.save()
        
        status_label = "suspended" if not user_obj.is_active else "reactivated"
        msg = f"Account {user_obj.username} has been {status_label}."
        log_system_event(request.user, "USER_SUSPENSION_TOGGLED", level="AUDIT", details=f"Admin {request.user.username} {status_label} account {user_obj.username} ({user_obj.role}).")
        return Response({
            'detail': msg,
            'is_active': user_obj.is_active,
            'user': AdminUserSerializer(user_obj).data
        })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsStrictSystemAdmin])
    def bulk_suspend(self, request):
        user_ids = request.data.get('user_ids', [])
        action_type = request.data.get('action', 'suspend')
        if not user_ids or not isinstance(user_ids, list):
            return Response({'detail': 'Please provide a non-empty list of user_ids.'}, status=status.HTTP_400_BAD_REQUEST)
        
        new_active = (action_type == 'unsuspend')
        target_qs = User.objects.filter(id__in=user_ids).exclude(id=request.user.id)
        count = target_qs.update(is_active=new_active)
        status_label = "reactivated" if new_active else "suspended"
        msg = f"Successfully {status_label} {count} user account(s)."
        log_system_event(request.user, "BULK_USER_SUSPEND_SUCCESS", level="AUDIT", details=msg)
        return Response({'detail': msg, 'count': count, 'is_active': new_active})

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsPlatformCoordinator)])
    def onboard_single_staff(self, request):
        is_coordinator = request.user.role == 'platform_coordinator'
        role = (request.data.get('role') or 'lecturer').strip().lower()
        if role in ['secretary', 'faculty_secretary']:
            role = 'faculty_admin'
        elif role == 'coordinator':
            role = 'platform_coordinator'

        # Platform Coordinator cannot create System Admin accounts
        if is_coordinator and role == 'admin':
            return Response(
                {'detail': 'Permission Denied: Platform Coordinators cannot onboard System Administrator accounts.'},
                status=status.HTTP_403_FORBIDDEN
            )

        allowed_roles = ['lecturer', 'dean', 'faculty_admin', 'registrar', 'accounts', 'dvc', 'vc', 'platform_coordinator']
        if not is_coordinator:
            allowed_roles.append('admin')

        if role not in allowed_roles:
            return Response(
                {'detail': f"Invalid staff role '{role}'. Allowed roles: {', '.join(allowed_roles)}"},
                status=status.HTTP_400_BAD_REQUEST
            )

        full_name = (request.data.get('full_name') or request.data.get('name') or '').strip()
        first_name = (request.data.get('first_name') or '').strip()
        last_name = (request.data.get('last_name') or '').strip()
        if full_name and not (first_name or last_name):
            parts = full_name.split(' ', 1)
            first_name = parts[0]
            last_name = parts[1] if len(parts) > 1 else ''
        elif not full_name and (first_name or last_name):
            full_name = f"{first_name} {last_name}".strip()

        email = (request.data.get('email') or '').strip().lower()
        username = (request.data.get('username') or '').strip()
        phone = (request.data.get('phone') or request.data.get('phone_number') or '').strip()
        gender = normalize_gender(request.data.get('gender'))
        faculty_id = request.data.get('faculty_id') or request.data.get('faculty')
        provided_pass = (
            request.data.get('initial_password') or
            request.data.get('password') or
            request.data.get('custom_password') or
            request.data.get('one_time_password') or
            request.data.get('default_password')
        )
        if provided_pass and str(provided_pass).strip():
            raw_password = str(provided_pass).strip()
        else:
            import random
            raw_password = f"CIU-{random.randint(100000, 999999)}"

        if not email and not username:
            return Response({'detail': 'Email address is required to onboard staff.'}, status=status.HTTP_400_BAD_REQUEST)

        import re
        if not username:
            if email:
                username = email.split('@')[0].lower()
            else:
                username = full_name.lower().replace(' ', '.')
        username = re.sub(r'[^a-zA-Z0-9._-]', '', username)

        base_username = username
        counter = 1
        while User.objects.filter(username__iexact=username).exists():
            username = f"{base_username}{counter}"
            counter += 1

        if email and User.objects.filter(email__iexact=email).exists():
            return Response({'detail': f"A user with email '{email}' already exists in the system."}, status=status.HTTP_400_BAD_REQUEST)

        faculty = None
        if faculty_id:
            faculty = Faculty.objects.filter(
                models.Q(id=int(faculty_id) if str(faculty_id).isdigit() else 0) |
                models.Q(code__iexact=str(faculty_id).strip())
            ).first()

        new_staff = User(
            username=username,
            email=email,
            first_name=first_name,
            last_name=last_name,
            role=role,
            phone=phone,
            phone_number=phone,
            gender=gender,
            faculty=faculty,
            must_change_password=True,
            is_active=True
        )
        new_staff.set_password(raw_password)
        new_staff.save()

        # Handle multiple faculties assignment
        assigned_faculties_data = request.data.get('assigned_faculties') or request.data.get('faculties') or []
        if isinstance(assigned_faculties_data, str):
            try:
                import json
                assigned_faculties_data = json.loads(assigned_faculties_data)
            except Exception:
                assigned_faculties_data = [assigned_faculties_data]
        if assigned_faculties_data:
            fac_objs = Faculty.objects.filter(
                models.Q(id__in=[int(x) for x in assigned_faculties_data if str(x).isdigit()]) |
                models.Q(code__in=[str(x).strip() for x in assigned_faculties_data if not str(x).isdigit()])
            )
            new_staff.assigned_faculties.set(fac_objs)
        elif faculty:
            new_staff.assigned_faculties.add(faculty)

        # Handle multiple course units assignment
        assigned_units_data = request.data.get('assigned_course_units') or request.data.get('course_units') or []
        if isinstance(assigned_units_data, str):
            try:
                import json
                assigned_units_data = json.loads(assigned_units_data)
            except Exception:
                assigned_units_data = [assigned_units_data]
        if assigned_units_data:
            cu_objs = CourseUnit.objects.filter(id__in=[int(x) for x in assigned_units_data if str(x).isdigit()])
            new_staff.assigned_course_units.set(cu_objs)
            # also link courses of these units
            linked_courses = Course.objects.filter(units__in=cu_objs).distinct()
            new_staff.assigned_courses.add(*linked_courses)

        if faculty:
            if role == 'dean' and not faculty.dean:
                faculty.dean = new_staff
                faculty.save()
            elif role == 'faculty_admin' and not faculty.secretary:
                faculty.secretary = new_staff
                faculty.save()

        msg = f"Successfully onboarded staff member {new_staff.get_full_name() or new_staff.username} as {new_staff.get_role_display()}."
        log_system_event(request.user, "SINGLE_STAFF_ONBOARDED", level="AUDIT", details=msg)
        return Response({
            'detail': msg,
            'role': new_staff.role,
            'one_time_password': raw_password,
            'staff': AdminUserSerializer(new_staff).data,
            'credentials': {
                'username': new_staff.username,
                'email': new_staff.email,
                'temporary_password': raw_password,
                'one_time_password': raw_password,
                'role': new_staff.role,
                'role_display': new_staff.get_role_display(),
                'faculty': faculty.code if faculty else None
            }
        }, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsRegistrar)])
    def onboard_single_student(self, request):
        reg_number = (request.data.get('reg_number') or request.data.get('registration_number') or request.data.get('reg_no') or '').strip()
        full_name = (request.data.get('full_name') or request.data.get('name') or '').strip()
        email = (request.data.get('email') or '').strip().lower()
        gender = normalize_gender(request.data.get('gender'))
        phone = (request.data.get('phone') or '').strip()[:30]
        faculty_val = request.data.get('faculty_id') or request.data.get('faculty')
        entry_year_raw = request.data.get('entry_year') or 2026
        intake_raw = (request.data.get('intake') or 'January Intake').strip()
        year_of_study_raw = request.data.get('year_of_study') or 1
        semester_raw = request.data.get('semester') or 1
        provided_pass = (
            request.data.get('initial_password') or
            request.data.get('password') or
            request.data.get('custom_password') or
            request.data.get('one_time_password') or
            request.data.get('default_password')
        )
        if provided_pass and str(provided_pass).strip():
            raw_password = str(provided_pass).strip()
        else:
            import random
            raw_password = f"CIU-{random.randint(100000, 999999)}"

        if not reg_number:
            return Response({'detail': 'Registration Number is required to onboard a student.'}, status=status.HTTP_400_BAD_REQUEST)
        if not full_name:
            return Response({'detail': 'Student Full Name is required.'}, status=status.HTTP_400_BAD_REQUEST)

        # Parse name
        name_parts = full_name.split(' ', 1)
        first_name = name_parts[0] if name_parts else 'Student'
        last_name = name_parts[1] if len(name_parts) > 1 else ''

        # Parse entry year
        try:
            entry_year = int(re.sub(r'[^\d]', '', str(entry_year_raw)))
        except Exception:
            entry_year = 2026

        # Parse year of study
        try:
            year_of_study = int(re.sub(r'[^\d]', '', str(year_of_study_raw)))
            if year_of_study not in [1, 2, 3, 4, 5]:
                year_of_study = 1
        except Exception:
            year_of_study = 1

        # Parse semester
        try:
            semester = int(re.sub(r'[^\d]', '', str(semester_raw)))
            if semester not in [1, 2]:
                semester = 1
        except Exception:
            semester = 1

        intake = normalize_intake(intake_raw) or intake_raw

        # Username generation: clean reg_number to alphanumeric
        username = re.sub(r'[^a-zA-Z0-9]', '', reg_number).lower()
        if not username:
            username = f"std{random.randint(10000, 99999)}"

        if not email:
            email = f"{username}@ciu.ac.ug"

        # Check existing student
        clean_norm = lambda x: re.sub(r'[\s/_-]+', '', str(x or '')).upper()
        norm_reg = clean_norm(reg_number)
        
        for existing in User.objects.filter(models.Q(role='student') | models.Q(reg_number__isnull=False)):
            if clean_norm(existing.reg_number or existing.registration_number or '') == norm_reg:
                return Response({
                    'detail': f"A student with Registration Number '{reg_number}' already exists in the system ({existing.username})."
                }, status=status.HTTP_400_BAD_REQUEST)

        if User.objects.filter(username__iexact=username).exists():
            base_un = username
            cnt = 1
            while User.objects.filter(username__iexact=f"{base_un}{cnt}").exists():
                cnt += 1
            username = f"{base_un}{cnt}"

        faculty = None
        if faculty_val:
            faculty = Faculty.objects.filter(
                models.Q(id=int(faculty_val) if str(faculty_val).isdigit() else 0) |
                models.Q(code__iexact=str(faculty_val).strip()) |
                models.Q(name__icontains=str(faculty_val).strip())
            ).first()

        new_student = User(
            username=username,
            email=email,
            first_name=first_name,
            last_name=last_name,
            phone=phone,
            role='student',
            gender=gender,
            reg_number=reg_number,
            faculty=faculty,
            entry_year=entry_year,
            intake=intake,
            year_of_study=year_of_study,
            semester=semester,
            tuition_paid_percentage=0.0,
            must_change_password=True,
            is_active=True
        )
        new_student.set_password(raw_password)
        new_student.save()

        # Handle optional assigned courses
        assigned_courses_data = request.data.get('assigned_courses') or request.data.get('courses') or []
        if isinstance(assigned_courses_data, str):
            try:
                import json
                assigned_courses_data = json.loads(assigned_courses_data)
            except Exception:
                assigned_courses_data = [assigned_courses_data]
        if assigned_courses_data:
            course_objs = Course.objects.filter(
                models.Q(id__in=[int(x) for x in assigned_courses_data if str(x).isdigit()]) |
                models.Q(code__in=[str(x).strip() for x in assigned_courses_data if not str(x).isdigit()])
            )
            new_student.assigned_courses.set(course_objs)

        msg = f"Successfully onboarded student {new_student.get_full_name() or new_student.reg_number} ({new_student.reg_number})."
        log_system_event(request.user, "SINGLE_STUDENT_ONBOARDED", level="AUDIT", details=msg)
        return Response({
            'detail': msg,
            'student': AdminUserSerializer(new_student).data,
            'credentials': {
                'username': new_student.username,
                'reg_number': new_student.reg_number,
                'email': new_student.email,
                'temporary_password': raw_password,
                'role': 'student',
                'must_change_password': True,
                'faculty': faculty.code if faculty else None
            }
        }, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsPlatformCoordinator)])
    def bulk_reset_passwords(self, request):
        user_ids = request.data.get('user_ids', [])
        new_password = (request.data.get('new_password') or request.data.get('password') or '').strip()
        if not user_ids or not isinstance(user_ids, list):
            return Response({'detail': 'Please provide a non-empty list of user_ids.'}, status=status.HTTP_400_BAD_REQUEST)
        if not new_password:
            return Response({'detail': 'new_password parameter is required for bulk password reset.'}, status=status.HTTP_400_BAD_REQUEST)

        users_to_update = User.objects.filter(id__in=user_ids)
        if request.user.role == 'platform_coordinator':
            users_to_update = users_to_update.exclude(models.Q(role='admin') | models.Q(is_superuser=True) | models.Q(username__iexact='admin'))

        updated_count = 0
        for u in users_to_update:
            u.set_password(new_password)
            u.must_change_password = True
            u.save()
            updated_count += 1

        msg = f"Bulk password reset completed for {updated_count} user accounts."
        log_system_event(request.user, "BULK_PASSWORD_RESET_SUCCESS", level="AUDIT", details=msg)
        return Response({
            'detail': msg,
            'count': updated_count,
            'new_password': new_password
        })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsFacultyAdmin])
    def bulk_assign_year_and_courses(self, request):
        user_ids = request.data.get('user_ids', [])
        year_of_study = request.data.get('year_of_study')
        semester = request.data.get('semester')
        faculty_id = request.data.get('faculty_id')
        course_ids = request.data.get('course_ids', [])

        if not user_ids or not isinstance(user_ids, list):
            return Response({'detail': 'Please provide a non-empty list of user_ids.'}, status=status.HTTP_400_BAD_REQUEST)

        students = User.objects.filter(id__in=user_ids)
        updated_count = 0

        target_faculty = None
        if faculty_id:
            try:
                target_faculty = Faculty.objects.get(id=int(faculty_id))
            except Faculty.DoesNotExist:
                pass

        target_courses = []
        if course_ids and isinstance(course_ids, list):
            target_courses = list(Course.objects.filter(id__in=[int(c) for c in course_ids if str(c).isdigit()]))

        for student in students:
            if year_of_study is not None and str(year_of_study).isdigit():
                student.year_of_study = int(year_of_study)
            if semester is not None and str(semester).isdigit():
                student.semester = int(semester)
            if target_faculty:
                student.faculty = target_faculty
            student.save()

            if target_courses:
                student.assigned_courses.set(target_courses)

            updated_count += 1

        msg = f"Bulk student allocation updated successfully for {updated_count} student accounts!"
        log_system_event(request.user, "BULK_STUDENT_ALLOCATION_SUCCESS", level="AUDIT", details=msg)
        return Response({
            'detail': msg,
            'count': updated_count
        })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsRegistrar])
    def bulk_allocate_csv(self, request):
        uploaded_file = request.FILES.get('file') or request.FILES.get('csv_file') or request.FILES.get('excel_file')
        raw_content = request.data.get('content') or request.data.get('csv_text') or request.data.get('csv_content')

        if not uploaded_file and not raw_content:
            return Response({'detail': 'Please upload an Excel (.xlsx/.xls) or CSV (.csv) file or provide csv_text data.'}, status=status.HTTP_400_BAD_REQUEST)

        rows = parse_tabular_file(uploaded_file=uploaded_file, raw_content=raw_content)
        if not rows:
            return Response({'detail': 'No allocation rows found in the uploaded file.'}, status=status.HTTP_400_BAD_REQUEST)

        allocated_count = 0
        duplicate_count = 0
        not_found_count = 0
        total_rows = 0
        seen_entries = set()

        for row_dict in rows:
            total_rows += 1
            reg_num = (row_dict.get('reg_number') or row_dict.get('reg_no') or row_dict.get('reg no') or
                       row_dict.get('registration_number') or row_dict.get('student_id') or
                       row_dict.get('username') or row_dict.get('email') or '')
            faculty_code = (row_dict.get('faculty_code') or row_dict.get('faculty') or row_dict.get('faculty code') or
                            row_dict.get('fac') or '')
            course_code = (row_dict.get('course_code') or row_dict.get('course') or row_dict.get('course code') or
                           row_dict.get('program') or row_dict.get('program_code') or '')
            year_val_raw = (row_dict.get('year_of_study') or row_dict.get('year') or row_dict.get('year of study') or
                            row_dict.get('yos') or '')
            semester_raw = (row_dict.get('semester') or row_dict.get('sem') or '')

            if not reg_num:
                continue

            # Deduplication key across file batch
            batch_key = (str(reg_num).lower(), str(faculty_code).lower(), str(course_code).lower(), str(year_val_raw), str(semester_raw))
            if batch_key in seen_entries:
                duplicate_count += 1
                continue
            seen_entries.add(batch_key)

            # Locate student
            student = (User.objects.filter(role='student', reg_number__iexact=reg_num).first() or
                       User.objects.filter(role='student', username__iexact=reg_num).first() or
                       User.objects.filter(role='student', email__iexact=reg_num).first() or
                       User.objects.filter(reg_number__iexact=reg_num).first())

            if not student:
                not_found_count += 1
                continue

            # Check Faculty restrictions for Faculty Admin / Secretary
            target_fac = None
            if faculty_code:
                target_fac = Faculty.objects.filter(code__iexact=faculty_code).first() or Faculty.objects.filter(name__icontains=faculty_code).first()

            if request.user.role in ['faculty_admin', 'dean']:
                user_fac = request.user.faculty or (request.user.administered_faculties.first() if hasattr(request.user, 'administered_faculties') else None)
                if user_fac and target_fac and target_fac != user_fac:
                    continue

            # Course lookup
            target_course = None
            if course_code:
                target_course = Course.objects.filter(code__iexact=course_code).first() or Course.objects.filter(name__icontains=course_code).first()

            # Year of study
            year_val = None
            if year_val_raw:
                cleaned_yr = re.sub(r'[^\d]', '', str(year_val_raw))
                if cleaned_yr and int(cleaned_yr) in [1, 2, 3, 4]:
                    year_val = int(cleaned_yr)

            # Semester
            sem_val = None
            if semester_raw:
                cleaned_sem = re.sub(r'[^\d]', '', str(semester_raw))
                if cleaned_sem and int(cleaned_sem) in [1, 2]:
                    sem_val = int(cleaned_sem)

            # Check if student already has this exact allocation (idempotent / duplicate ignore)
            is_already_allocated = True
            if target_fac and student.faculty != target_fac:
                is_already_allocated = False
            if target_course and not student.assigned_courses.filter(id=target_course.id).exists():
                is_already_allocated = False
            if year_val is not None and student.year_of_study != year_val:
                is_already_allocated = False
            if sem_val is not None and student.semester != sem_val:
                is_already_allocated = False

            if is_already_allocated:
                duplicate_count += 1
                continue

            # Apply changes
            if target_fac:
                student.faculty = target_fac
            if year_val is not None:
                student.year_of_study = year_val
            if sem_val is not None:
                student.semester = sem_val
            student.save()

            if target_course:
                student.assigned_courses.add(target_course)

            allocated_count += 1

        msg = f"Bulk student allocation completed: {allocated_count} unique student allocation(s) applied. {duplicate_count} duplicate row(s) ignored."
        log_system_event(request.user, "BULK_STUDENT_ALLOCATION_CSV_SUCCESS", level="AUDIT", details=msg)
        return Response({
            'detail': msg,
            'allocated_count': allocated_count,
            'updated': allocated_count,
            'duplicate_count': duplicate_count,
            'skipped_duplicates': duplicate_count,
            'not_found_count': not_found_count,
            'total_rows': total_rows
        })

    @action(detail=False, methods=['get'])
    def sample_allocation_csv(self, request):
        response = HttpResponse(content_type='text/csv; charset=utf-8')
        response['Content-Disposition'] = 'attachment; filename="sample_student_allocations.csv"'
        writer = csv.writer(response)
        writer.writerow(['reg_number', 'faculty_code', 'course_code', 'year_of_study', 'semester'])
        writer.writerow(['2026SOBAT-A001', 'SOBAT', 'BIT2026', '2', '1'])
        writer.writerow(['2026FST-A002', 'FST', 'BCS2026', '1', '2'])
        writer.writerow(['2026FAS-A003', 'FAS', 'BSN2026', '3', '1'])
        return response

    @action(detail=False, methods=['get'])
    def sample_student_file(self, request):
        fmt = request.query_params.get('format', 'csv').lower().strip()
        headers = ['Registration Number', 'Full Name', 'Gender', 'Email', 'Faculty Code', 'Entry Year', 'Intake', 'Year of Study', 'Semester', 'Phone Contact']
        sample_rows = [
            ['2026SOBAT-B001', 'KIGOZI IVAN', 'Male', 'ikigozi@ciu.ac.ug', 'SOBAT', 2026, 'January Intake', 1, 1, '0772123456'],
            ['2026FST-B002', 'NAMUGANGA SARAH', 'Female', 'snamuganga@ciu.ac.ug', 'FST', 2026, 'March Intake', 1, 1, '0701987654'],
            ['2026SONM-B003', 'ATUHAIRE PATIENCE', 'Female', 'patuhaire@ciu.ac.ug', 'SONM', 2026, 'May Intake', 1, 2, '0783456789'],
            ['2026SOPH-B004', 'MUGISHA BRIAN', 'Male', 'bmugisha@ciu.ac.ug', 'SOPH', 2026, 'August Intake', 2, 1, '0754112233'],
            ['2026IAH-B005', 'NAJJEMBA GLORIA', 'Female', 'gnajjemba@ciu.ac.ug', 'IAH', 2026, 'October Intake', 1, 1, '0778990011'],
            ['2026SOBAT-B006', 'TUMWESIGYE DAVID', 'Male', 'dtumwesigye@ciu.ac.ug', 'SOBAT', 2026, 'December Intake', 3, 2, '0789001122']
        ]
        if fmt in ['xlsx', 'excel', 'xls']:
            return generate_excel_response('sample_student_onboarding.xlsx', headers, sample_rows, sheet_title="Students Onboarding")
        return generate_csv_response('sample_student_onboarding.csv', headers, sample_rows)

    @action(detail=False, methods=['get'])
    def sample_student_csv(self, request):
        return self.sample_student_file(request)

    @action(detail=False, methods=['get'])
    def sample_student_excel(self, request):
        return self.sample_student_file(request)

    @action(detail=False, methods=['get'])
    def sample_staff_file(self, request):
        fmt = request.query_params.get('format', 'csv').lower().strip()
        headers = ['Employee Name', 'Gender', 'Phone Contact', 'Email', 'User Name', 'Role', 'Faculty Code']
        sample_rows = [
            ['JOHN CHARLES OKIRIA', 'Male', '0772409126', 'jokiria@ciu.ac.ug', 'CIU01', 'lecturer', 'SOBAT'],
            ['DR. SENGOOBA ASUMAN', 'Male', '0702487553', 'asengooba@ciu.ac.ug', 'CIU02', 'lecturer', 'FST'],
            ['LONY TITUS OKELLO', 'Male', '0772557156', 'tlony@ciu.ac.ug', 'CIU03', 'lecturer', 'FAS'],
            ['TUSUUBIRA SHARIFU', 'Female', '0770000000', 'stusuubira@ciu.ac.ug', 'CIU04', 'lecturer', 'SOBAT'],
            ['DR. NAKITTO MARIA', 'Female', '0782334455', 'mnakitto@ciu.ac.ug', 'CIU05', 'faculty_admin', 'SOBAT'],
            ['PROF. SSEMAKULA PETER', 'Male', '0752112233', 'pssemakula@ciu.ac.ug', 'CIU06', 'dean', 'FST']
        ]
        if fmt in ['xlsx', 'excel', 'xls']:
            return generate_excel_response('sample_staff_list.xlsx', headers, sample_rows, sheet_title="Staff Onboarding")
        return generate_csv_response('sample_staff_list.csv', headers, sample_rows)

    @action(detail=False, methods=['get'])
    def sample_staff_csv(self, request):
        return self.sample_staff_file(request)

    @action(detail=False, methods=['get'])
    def sample_staff_excel(self, request):
        headers = ['Employee Name', 'Phone Contact', 'Email', 'User Name', 'Role', 'Faculty Code']
        sample_rows = [
            ['JOHN CHARLES OKIRIA', '0772409126', 'jokiria@ciu.ac.ug', 'CIU01', 'lecturer', 'SOBAT'],
            ['DR. SENGOOBA ASUMAN', '0702487553', 'asengooba@ciu.ac.ug', 'CIU02', 'lecturer', 'FST'],
            ['LONY TITUS OKELLO', '0772557156', 'tlony@ciu.ac.ug', 'CIU03', 'lecturer', 'FAS'],
            ['TUSUUBIRA SHARIFU', '0770000000', 'stusuubira@ciu.ac.ug', 'CIU04', 'lecturer', 'SOBAT'],
            ['DR. NAKITTO MARIA', '0782334455', 'mnakitto@ciu.ac.ug', 'CIU05', 'faculty_admin', 'SOBAT'],
            ['PROF. SSEMAKULA PETER', '0752112233', 'pssemakula@ciu.ac.ug', 'CIU06', 'dean', 'FST']
        ]
        return generate_excel_response('sample_staff_list.xlsx', headers, sample_rows, sheet_title="Staff Onboarding")

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsPlatformCoordinator])
    def bulk_onboard_staff(self, request):
        uploaded_file = request.FILES.get('file') or request.FILES.get('staff_file') or request.FILES.get('excel_file') or request.FILES.get('csv_file')
        raw_content = request.data.get('content') or request.data.get('csv_content')
        default_role = request.data.get('default_role', 'lecturer')
        default_faculty_id = request.data.get('faculty_id')
        default_password = request.data.get('default_password') or 'Kampus@2026'

        if not uploaded_file and not raw_content:
            return Response({'detail': 'Please provide an Excel (.xls, .xlsx) or CSV file containing staff members.'}, status=status.HTTP_400_BAD_REQUEST)

        rows = parse_tabular_file(uploaded_file=uploaded_file, raw_content=raw_content)
        if not rows:
            return Response({'detail': 'No staff rows found in the uploaded file.'}, status=status.HTTP_400_BAD_REQUEST)

        default_faculty = None
        if default_faculty_id:
            default_faculty = Faculty.objects.filter(models.Q(id=int(default_faculty_id) if str(default_faculty_id).isdigit() else 0) | models.Q(code__iexact=str(default_faculty_id).strip())).first()

        created_users = []
        updated_users = []
        skipped_users = []
        created_count = 0
        updated_count = 0
        skipped_count = 0

        from django.contrib.auth.hashers import make_password
        hashed_default_pwd = make_password(default_password)
        valid_roles = dict(User.ROLE_CHOICES)

        for row in rows:
            raw_name = ''
            raw_gender = ''
            raw_phone = ''
            raw_email = ''
            raw_username = ''
            raw_role = ''
            raw_faculty = ''
            raw_pwd_col = ''

            for k, v in row.items():
                k_clean = str(k).strip().lower()
                val_str = str(v).strip() if v is not None else ''

                if any(x in k_clean for x in ['employee name', 'staff name', 'full name', 'name']) and not any(x in k_clean for x in ['user', 'login']):
                    raw_name = raw_name or val_str
                elif any(x in k_clean for x in ['gender', 'sex']):
                    raw_gender = raw_gender or val_str
                elif any(x in k_clean for x in ['phone', 'contact', 'telephone', 'mobile', 'cell']):
                    raw_phone = raw_phone or val_str
                elif any(x in k_clean for x in ['email', 'mail']):
                    raw_email = raw_email or val_str
                elif any(x in k_clean for x in ['user name', 'username', 'staff id', 'staff no']):
                    raw_username = raw_username or val_str
                elif any(x in k_clean for x in ['role', 'designation', 'position']):
                    raw_role = raw_role or val_str
                elif any(x in k_clean for x in ['faculty', 'department', 'school']):
                    raw_faculty = raw_faculty or val_str
                elif any(x in k_clean for x in ['password', 'otp', 'one time password', 'temp password', 'initial password']):
                    raw_pwd_col = raw_pwd_col or val_str

            if not raw_name and not raw_username and not raw_email:
                continue

            gender_val = normalize_gender(raw_gender)

            # Parse name
            name_parts = raw_name.split()
            first_name = name_parts[0] if name_parts else 'Staff'
            last_name = ' '.join(name_parts[1:]) if len(name_parts) > 1 else ''

            # Parse username
            username = raw_username.strip()
            if not username:
                if raw_email and '@' in raw_email:
                    username = raw_email.split('@')[0].strip()
                else:
                    username = f"{first_name[:3].lower()}{random.randint(100, 999)}"

            # Parse email
            email = raw_email.strip().lower()
            if not email:
                email = f"{username.lower()}@ciu.ac.ug"

            # Parse role
            target_role = default_role
            if raw_role:
                r_low = raw_role.strip().lower()
                for r_code, r_label in valid_roles.items():
                    if r_low == r_code.lower() or r_low == r_label.lower():
                        target_role = r_code
                        break

            # Parse faculty
            target_faculty = default_faculty
            if raw_faculty:
                fac = Faculty.objects.filter(models.Q(code__iexact=raw_faculty) | models.Q(name__icontains=raw_faculty)).first()
                if fac:
                    target_faculty = fac

            # Deduplication: Check if username already exists
            existing_user = User.objects.filter(username__iexact=username).first()
            if existing_user:
                did_update = False
                if target_faculty and not existing_user.faculty:
                    existing_user.faculty = target_faculty
                    did_update = True
                if raw_phone and not existing_user.phone:
                    existing_user.phone = raw_phone[:20]
                    did_update = True
                if raw_gender and (not existing_user.gender or existing_user.gender == 'other'):
                    existing_user.gender = gender_val
                    did_update = True
                if did_update:
                    existing_user.save()
                    updated_count += 1
                    updated_users.append({
                        'username': username,
                        'name': f"{existing_user.first_name} {existing_user.last_name}".strip(),
                        'role': existing_user.role,
                        'gender': existing_user.gender,
                        'faculty': existing_user.faculty.code if existing_user.faculty else None
                    })
                else:
                    skipped_count += 1
                    skipped_users.append({
                        'username': username,
                        'email': email,
                        'name': raw_name or f"{first_name} {last_name}".strip(),
                        'reason': f"Username '{username}' already exists in system"
                    })
                continue

            try:
                staff_otp = raw_pwd_col or default_password or f"CIU-{random.randint(100000, 999999)}"
                row_pwd_hash = make_password(staff_otp) if staff_otp != default_password else hashed_default_pwd

                new_user = User(
                    username=username,
                    email=email,
                    first_name=first_name,
                    last_name=last_name,
                    phone=raw_phone[:20] if raw_phone else '',
                    gender=gender_val,
                    role=target_role,
                    faculty=target_faculty,
                    password=row_pwd_hash,
                    must_change_password=True
                )
                new_user.save()

                created_count += 1
                created_users.append({
                    'id': new_user.id,
                    'username': new_user.username,
                    'name': f"{new_user.first_name} {new_user.last_name}".strip(),
                    'email': new_user.email,
                    'phone': new_user.phone,
                    'role': new_user.role,
                    'faculty': target_faculty.code if target_faculty else None,
                    'one_time_password': staff_otp,
                    'temporary_password': staff_otp
                })
            except Exception as e:
                skipped_count += 1
                skipped_users.append({
                    'username': username,
                    'email': email,
                    'name': raw_name,
                    'reason': f"Database error: {str(e)}"
                })

        msg = f"Bulk Staff Onboarding: Successfully processed staff roster ({created_count} created, {updated_count} updated, {skipped_count} skipped/duplicates)."
        log_system_event(request.user, "BULK_STAFF_ONBOARDING_SUCCESS", level="AUDIT", details=msg)

        return Response({
            'detail': msg,
            'total_rows': len(rows),
            'created_count': created_count,
            'updated_count': updated_count,
            'skipped_count': skipped_count,
            'created_users': created_users,
            'updated_users': updated_users,
            'skipped_users': skipped_users
        })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsPlatformCoordinator | IsLecturer | IsFacultyAdmin | IsDean])
    def promote_class(self, request):
        user = request.user
        faculty_id = request.data.get('faculty_id')
        course_id = request.data.get('course_id')
        current_year = request.data.get('current_year')
        current_semester = request.data.get('current_semester')
        entry_year = request.data.get('entry_year')
        intake = request.data.get('intake')
        promotion_target = request.data.get('promotion_target') or request.data.get('promotion_mode') or 'next_year'
        target_year = request.data.get('target_year')
        target_semester = request.data.get('target_semester')
        student_updates = request.data.get('students', [])
        student_ids = request.data.get('student_ids', [])

        if not student_updates and student_ids:
            student_updates = [{'id': sid, 'selected': True} for sid in student_ids]

        if not student_updates or not isinstance(student_updates, list):
            qs = User.objects.filter(role='student')
            if faculty_id:
                qs = qs.filter(faculty_id=int(faculty_id))
            if course_id:
                qs = qs.filter(models.Q(assigned_courses__id=int(course_id)) | models.Q(course_applications__course_id=int(course_id), course_applications__status='approved')).distinct()
            if current_year:
                qs = qs.filter(year_of_study=int(current_year))
            if current_semester:
                qs = qs.filter(semester=int(current_semester))
            if entry_year and str(entry_year) != 'All':
                try:
                    qs = qs.filter(entry_year=int(entry_year))
                except (ValueError, TypeError):
                    pass
            if intake and str(intake) != 'All':
                qs = qs.filter(intake__iexact=str(intake).strip())
            student_updates = [{'id': st.id, 'selected': True} for st in qs]

        if not student_updates:
            return Response({'detail': 'No eligible student accounts found to promote.'}, status=status.HTTP_400_BAD_REQUEST)

        updated_count = 0
        updated_students = []

        for item in student_updates:
            s_id = item.get('id')
            if not s_id or not item.get('selected', True):
                continue
            try:
                st = User.objects.get(id=s_id, role='student')
                if user.role in ['faculty_admin', 'dean']:
                    sec_faculty = user.faculty or (user.administered_faculties.first() if hasattr(user, 'administered_faculties') else None)
                    if sec_faculty and st.faculty != sec_faculty:
                        continue

                cust_year = item.get('target_year')
                cust_sem = item.get('target_semester')

                if cust_year:
                    st.year_of_study = int(cust_year)
                elif promotion_target == 'next_semester':
                    if st.semester == 1:
                        st.semester = 2
                    else:
                        st.semester = 1
                        st.year_of_study = min(4, st.year_of_study + 1)
                elif promotion_target == 'next_year' or target_year:
                    st.year_of_study = int(target_year) if target_year else min(4, st.year_of_study + 1)
                    st.semester = 1
                else:
                    st.year_of_study = min(4, st.year_of_study + 1)

                if cust_sem:
                    st.semester = int(cust_sem)
                elif target_semester:
                    st.semester = int(target_semester)

                if item.get('reg_number'):
                    st.reg_number = item.get('reg_number')
                st.save()
                updated_count += 1
                updated_students.append(st)
            except User.DoesNotExist:
                continue

        msg = f"Promotion Executed: Successfully promoted {updated_count} student(s) to Year {updated_students[0].year_of_study if updated_students else ''} (Semester {updated_students[0].semester if updated_students else ''})."
        log_system_event(user, f"STUDENT_PROMOTION_SUCCESS: {msg}", level="INFO")
        return Response({
            'detail': msg,
            'count': updated_count,
            'students': AdminUserSerializer(updated_students, many=True).data
        })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsRegistrar])
    def upload_students(self, request):
        file_obj = request.FILES.get('file') or request.FILES.get('excel_file') or request.FILES.get('csv_file') or request.FILES.get('student_file')
        raw_content = request.data.get('content') or request.data.get('csv_content') or request.data.get('csv_text')
        if not file_obj and not raw_content:
            return Response({'detail': 'Please upload an Excel (.xlsx/.xls) or CSV (.csv) file.'}, status=status.HTTP_400_BAD_REQUEST)

        filename = getattr(file_obj, 'name', '').lower() if file_obj else ''
        rows = []

        if file_obj:
            file_bytes = file_obj.read()
            if filename.endswith('.xls') or file_bytes.startswith(b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'):
                # Process with xlrd (.xls legacy Excel format)
                try:
                    import xlrd
                    wb = xlrd.open_workbook(file_contents=file_bytes)
                    for sheet_name in wb.sheet_names():
                        ws = wb.sheet_by_name(sheet_name)
                        if ws.nrows < 2: continue
                        headers = [re.sub(r'[\s_]+', ' ', str(cell).strip().lower().replace('.', '')) for cell in ws.row_values(0)]
                        for r_idx in range(1, ws.nrows):
                            row_vals = [clean_sheet_cell(c) for c in ws.row_values(r_idx)]
                            if not any(row_vals): continue
                            row_dict = {headers[i]: row_vals[i] for i in range(min(len(headers), len(row_vals)))}
                            rows.append(row_dict)
                except Exception as ex1:
                    try:
                        import openpyxl, io
                        wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
                        for ws in wb.worksheets:
                            iter_rows = list(ws.iter_rows(values_only=True))
                            if not iter_rows: continue
                            headers = [re.sub(r'[\s_]+', ' ', str(c or '').strip().lower().replace('.', '')) for c in iter_rows[0]]
                            for row_data in iter_rows[1:]:
                                row_vals = [clean_sheet_cell(c) for c in row_data]
                                if not any(row_vals): continue
                                row_dict = {headers[i]: row_vals[i] for i in range(min(len(headers), len(row_vals)))}
                                rows.append(row_dict)
                    except Exception as ex2:
                        return Response({'detail': f'Error reading Excel file: {str(ex1)} | {str(ex2)}'}, status=status.HTTP_400_BAD_REQUEST)

            elif filename.endswith('.xlsx') or file_bytes.startswith(b'PK\x03\x04'):
                # Process with openpyxl (.xlsx modern Excel format)
                try:
                    import openpyxl, io
                    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
                    for ws in wb.worksheets:
                        iter_rows = list(ws.iter_rows(values_only=True))
                        if not iter_rows: continue
                        headers = [re.sub(r'[\s_]+', ' ', str(c or '').strip().lower().replace('.', '')) for c in iter_rows[0]]
                        for row_data in iter_rows[1:]:
                            row_vals = [clean_sheet_cell(c) for c in row_data]
                            if not any(row_vals): continue
                            row_dict = {headers[i]: row_vals[i] for i in range(min(len(headers), len(row_vals)))}
                            rows.append(row_dict)
                except Exception as ex1:
                    try:
                        import xlrd
                        wb = xlrd.open_workbook(file_contents=file_bytes)
                        for sheet_name in wb.sheet_names():
                            ws = wb.sheet_by_name(sheet_name)
                            if ws.nrows < 2: continue
                            headers = [re.sub(r'[\s_]+', ' ', str(cell).strip().lower().replace('.', '')) for cell in ws.row_values(0)]
                            for r_idx in range(1, ws.nrows):
                                row_vals = [clean_sheet_cell(c) for c in ws.row_values(r_idx)]
                                if not any(row_vals): continue
                                row_dict = {headers[i]: row_vals[i] for i in range(min(len(headers), len(row_vals)))}
                                rows.append(row_dict)
                    except Exception as ex2:
                        return Response({'detail': f'Error reading Excel file: {str(ex1)} | {str(ex2)}'}, status=status.HTTP_400_BAD_REQUEST)

            else:
                # Process as CSV
                try:
                    import io
                    text_str = None
                    for enc in ['utf-8-sig', 'utf-8', 'latin-1', 'cp1252']:
                        try:
                            text_str = file_bytes.decode(enc)
                            break
                        except UnicodeDecodeError:
                            continue
                    if text_str is None:
                        text_str = file_bytes.decode('utf-8', errors='ignore')
                    reader = csv.reader(io.StringIO(text_str))
                    header = None
                    for r in reader:
                        if not r or not any(r): continue
                        if header is None:
                            header = [re.sub(r'[\s_]+', ' ', c.strip().lower().replace('.', '')) for c in r]
                            continue
                        row_dict = {header[i]: clean_sheet_cell(r[i]) for i in range(min(len(header), len(r)))}
                        rows.append(row_dict)
                except Exception as e:
                    return Response({'detail': f'Failed to parse CSV file: {str(e)}'}, status=status.HTTP_400_BAD_REQUEST)

        elif raw_content:
            import io
            reader = csv.reader(io.StringIO(raw_content))
            header = None
            for r in reader:
                if not r or not any(r): continue
                if header is None:
                    header = [re.sub(r'[\s_]+', ' ', c.strip().lower().replace('.', '')) for c in r]
                    continue
                row_dict = {header[i]: clean_sheet_cell(r[i]) for i in range(min(len(header), len(r)))}
                rows.append(row_dict)

        if not rows:
            return Response({'detail': 'No student records found in the uploaded file.'}, status=status.HTTP_400_BAD_REQUEST)

        created_students = []
        skipped_students = []
        created_count = 0
        skipped_count = 0

        default_faculty_id = request.data.get('default_faculty_id') or request.data.get('faculty_id') or request.data.get('faculty')
        default_faculty_obj = None
        if default_faculty_id:
            if str(default_faculty_id).isdigit():
                default_faculty_obj = Faculty.objects.filter(id=int(default_faculty_id)).first()
            else:
                default_faculty_obj = Faculty.objects.filter(code__iexact=str(default_faculty_id).strip()).first() or Faculty.objects.filter(name__icontains=str(default_faculty_id).strip()).first()

        default_batch_pass = request.data.get('default_password') or request.POST.get('default_password')
        if default_batch_pass:
            default_batch_pass = str(default_batch_pass).strip()

        default_entry_year = request.data.get('entry_year') or request.data.get('default_entry_year') or 2026
        try:
            default_entry_year = int(re.sub(r'[^\d]', '', str(default_entry_year)))
        except Exception:
            default_entry_year = 2026

        default_intake = (request.data.get('intake') or request.data.get('default_intake') or 'August Intake').strip()

        from django.contrib.auth.hashers import make_password
        pass_hash_cache = {}
        if default_batch_pass:
            pass_hash_cache[default_batch_pass] = make_password(default_batch_pass)

        for index, r in enumerate(rows, start=1):
            # Extract reg number
            reg = ''
            for k, v in r.items():
                if any(x in k for x in ['reg', 'registration', 'student no', 'student id', 'entry no']) and not any(x in k for x in ['date', 'time', 'status']):
                    reg = reg or v
            if not reg:
                reg = r.get('username') or f"2026SOBAT-B{index:03d}"
            reg = str(reg).strip()

            # Extract name
            surname = ''
            first_name_col = ''
            full_name_col = ''
            for k, v in r.items():
                if any(x in k for x in ['surname', 'last name']):
                    surname = surname or v
                elif any(x in k for x in ['first name', 'given name']):
                    first_name_col = first_name_col or v
                elif any(x in k for x in ['full name', 'student name', 'name', 'employee name']) and not any(x in k for x in ['user', 'faculty', 'course']):
                    full_name_col = full_name_col or v

            if surname or first_name_col:
                name = f"{first_name_col} {surname}".strip()
            elif full_name_col:
                name = full_name_col.strip()
            else:
                name = f"Student {index}"

            name_parts = name.split(' ', 1)
            first_name = name_parts[0] if name_parts else 'Student'
            last_name = name_parts[1] if len(name_parts) > 1 else ''

            # Extract email
            email = ''
            for k, v in r.items():
                if 'email' in k or 'mail' in k:
                    email = email or v
            email = str(email).strip().lower()

            # Username
            username = reg.replace('/', '-').replace(' ', '').lower()
            if not email:
                email = f"{username}@ciu.ac.ug"

            # Faculty
            fac_str = ''
            for k, v in r.items():
                if any(x in k for x in ['faculty', 'department', 'school', 'program']):
                    fac_str = fac_str or v
            fac_str = str(fac_str).strip()

            faculty_obj = None
            if fac_str:
                faculty_obj = Faculty.objects.filter(code__iexact=fac_str).first() or Faculty.objects.filter(name__icontains=fac_str).first()
                if not faculty_obj:
                    fac_lower = fac_str.lower()
                    if 'business' in fac_lower or 'sobat' in fac_lower or 'applied tech' in fac_lower:
                        faculty_obj = Faculty.objects.filter(code='SOBAT').first()
                    elif 'nursing' in fac_lower or 'sonm' in fac_lower:
                        faculty_obj = Faculty.objects.filter(code='SONM').first()
                    elif 'public health' in fac_lower or 'soph' in fac_lower:
                        faculty_obj = Faculty.objects.filter(code='SOPH').first()
                    elif 'allied' in fac_lower or 'iah' in fac_lower:
                        faculty_obj = Faculty.objects.filter(code='IAH').first()
                    elif 'science' in fac_lower or 'fst' in fac_lower:
                        faculty_obj = Faculty.objects.filter(code='FST').first()
            if not faculty_obj:
                faculty_obj = default_faculty_obj or Faculty.objects.first()

            # Entry Year
            entry_year_val = default_entry_year
            for k, v in r.items():
                if any(x in k for x in ['entry year', 'admission year', 'year of entry', 'cohort year']):
                    cleaned_y = re.sub(r'[^\d]', '', str(v))
                    if cleaned_y and len(cleaned_y) == 4:
                        entry_year_val = int(cleaned_y)
                        break

            # Intake
            intake_val = default_intake
            for k, v in r.items():
                if any(x in k for x in ['intake', 'admission intake', 'cohort']):
                    if str(v).strip():
                        intake_val = str(v).strip()
                        break
            intake_val = normalize_intake(intake_val)

            # Gender
            gender_val = 'other'
            for k, v in r.items():
                if any(x in k for x in ['gender', 'sex']):
                    gender_val = normalize_gender(v)
                    break

            # Year of study
            year_of_study = 1
            for k, v in r.items():
                if any(x in k for x in ['year of study', 'yos', 'study year']):
                    cleaned_yos = re.sub(r'[^\d]', '', str(v))
                    if cleaned_yos and int(cleaned_yos) in [1, 2, 3, 4, 5]:
                        year_of_study = int(cleaned_yos)
                        break

            # Semester
            semester = 1
            for k, v in r.items():
                if any(x in k for x in ['semester', 'sem']):
                    cleaned_s = re.sub(r'[^\d]', '', str(v))
                    if cleaned_s and int(cleaned_s) in [1, 2]:
                        semester = int(cleaned_s)
                        break

            # Phone
            phone = ''
            for k, v in r.items():
                if any(x in k for x in ['phone', 'contact', 'mobile', 'telephone']):
                    phone = phone or v
            phone = str(phone).strip()[:30]

            # Password
            specified_pass = ''
            for k, v in r.items():
                if any(x in k for x in ['password', 'otp', 'one time password']):
                    specified_pass = specified_pass or v
            specified_pass = str(specified_pass).strip() or default_batch_pass
            otp_pass = specified_pass if specified_pass else f"CIU-{random.randint(100000, 999999)}"

            if otp_pass not in pass_hash_cache:
                pass_hash_cache[otp_pass] = make_password(otp_pass)
            hashed_pass = pass_hash_cache[otp_pass]

            # Deduplication: Check if username or reg_number already exists
            existing_user = User.objects.filter(
                models.Q(username__iexact=username) |
                models.Q(reg_number__iexact=reg)
            ).first()

            if existing_user:
                skipped_count += 1
                skipped_students.append({
                    'username': existing_user.username,
                    'reg_number': reg,
                    'full_name': name,
                    'reason': f"Student account '{reg}' / '{existing_user.username}' already exists in system"
                })
                continue

            try:
                user_obj = User(
                    username=username,
                    email=email,
                    first_name=first_name,
                    last_name=last_name,
                    phone=phone,
                    role='student',
                    gender=gender_val,
                    reg_number=reg,
                    faculty=faculty_obj,
                    entry_year=entry_year_val,
                    intake=intake_val,
                    year_of_study=year_of_study,
                    semester=semester,
                    tuition_paid_percentage=0.0,
                    password=hashed_pass,
                    must_change_password=True
                )
                user_obj.save()

                created_count += 1
                created_students.append({
                    'id': user_obj.id,
                    'username': user_obj.username,
                    'reg_number': reg,
                    'full_name': name,
                    'email': email,
                    'gender': gender_val,
                    'gender_display': user_obj.get_gender_display(),
                    'faculty': faculty_obj.code if faculty_obj else (user_obj.faculty.code if user_obj.faculty else 'UNASSIGNED'),
                    'entry_year': entry_year_val,
                    'intake': intake_val,
                    'year_of_study': year_of_study,
                    'semester': semester,
                    'one_time_password': otp_pass,
                    'temporary_password': otp_pass
                })
            except Exception as e:
                skipped_count += 1
                skipped_students.append({
                    'username': username,
                    'reg_number': reg,
                    'full_name': name,
                    'reason': f"Database error: {str(e)}"
                })

        msg = f"Bulk Student Onboarding: Successfully onboarded {created_count} student account(s) ({skipped_count} skipped/duplicates)."
        log_system_event(request.user, "BATCH_STUDENT_IMPORT_SUCCESS", level="AUDIT", details=msg)
        return Response({
            'detail': msg,
            'total_rows': len(rows),
            'created_count': created_count,
            'skipped_count': skipped_count,
            'students': created_students,
            'skipped_students': skipped_students
        })


    @action(detail=False, methods=['get'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsAccountsPersonnel)])
    def ciu_cleared_students(self, request):
        examtype = request.query_params.get('examtype', 'EXAMS').strip().upper()
        if examtype not in ['EXAMS', 'TESTS']:
            examtype = 'EXAMS'
        acad = request.query_params.get('acad', '2026/2027').strip()
        sem = request.query_params.get('sem', '1').strip()

        other_type = 'TESTS' if examtype == 'EXAMS' else 'EXAMS'
        if sem in ['both', 'ALL', 'all']:
            r1 = fetch_external_cleared_students(examtype=examtype, acad=acad, sem='1') or []
            r2 = fetch_external_cleared_students(examtype=examtype, acad=acad, sem='2') or []
            cleared_api_records = (r1 if isinstance(r1, list) else []) + (r2 if isinstance(r2, list) else [])
            o1 = fetch_external_cleared_students(examtype=other_type, acad=acad, sem='1') or []
            o2 = fetch_external_cleared_students(examtype=other_type, acad=acad, sem='2') or []
            other_api_records = (o1 if isinstance(o1, list) else []) + (o2 if isinstance(o2, list) else [])
        else:
            cleared_api_records = fetch_external_cleared_students(examtype=examtype, acad=acad, sem=sem) or []
            other_api_records = fetch_external_cleared_students(examtype=other_type, acad=acad, sem=sem) or []

        exams_count = len(cleared_api_records) if examtype == 'EXAMS' else len(other_api_records)
        tests_count = len(cleared_api_records) if examtype == 'TESTS' else len(other_api_records)

        students = User.objects.filter(role='student').select_related('faculty')
        
        students_by_key = {}
        for s in students:
            reg = (s.reg_number or s.registration_number or '').strip().upper()
            if reg:
                students_by_key[reg] = s
            if s.username:
                students_by_key[s.username.strip().upper()] = s
            if s.email:
                students_by_key[s.email.strip().lower()] = s

        all_payload_records = []

        if isinstance(cleared_api_records, list):
            for idx, item in enumerate(cleared_api_records):
                if isinstance(item, dict):
                    reg_no = str(item.get('RegNo') or item.get('reg_no') or item.get('RegistrationNo') or item.get('StudentNo') or item.get('username') or '').strip()
                    name = str(item.get('StudentName') or item.get('name') or item.get('Fullname') or item.get('Student_Name') or 'CIU Student').strip()
                    program = str(item.get('Program') or item.get('Faculty') or item.get('Course') or item.get('Department') or item.get('StudyProgramme') or '').strip()
                    acad_year = str(item.get('AcademicYear') or item.get('AcadYear') or acad).strip()
                    sem_val = str(item.get('Semester') or item.get('Sem') or sem).strip()
                    status_txt = str(item.get('Status') or item.get('ClearanceStatus') or ('CLEARED (100%)' if examtype == 'EXAMS' else 'CLEARED (50% TESTS)')).strip()

                    matched_user = None
                    if reg_no:
                        matched_user = students_by_key.get(reg_no.upper())
                    if not matched_user and name:
                        for s in students:
                            if name.lower() in (s.get_full_name() or s.username).lower():
                                matched_user = s
                                break

                    rec_entry = {
                        'id': f"api_{idx+1}",
                        'raw_payload': item,
                        'reg_number': reg_no or 'N/A',
                        'student_name': name,
                        'program': program,
                        'acad_year': acad_year,
                        'semester': sem_val,
                        'status': status_txt,
                        'examtype': examtype,
                        'is_db_matched': bool(matched_user),
                    }

                    if matched_user:
                        clearance = check_student_clearance(matched_user, acad=acad, sem=sem)
                        rec_entry['db_student'] = {
                            'id': matched_user.id,
                            'username': matched_user.username,
                            'full_name': matched_user.get_full_name() or matched_user.username,
                            'email': matched_user.email,
                            'faculty': matched_user.faculty.name if matched_user.faculty else 'General / Unassigned',
                            'faculty_code': matched_user.faculty.code if matched_user.faculty else 'UNASSIGNED',
                            'tuition_paid_percentage': clearance['tuition_paid_percentage'],
                            'is_exam_cleared': clearance['is_exam_cleared'],
                            'is_test_cleared': clearance['is_test_cleared'],
                            'clearance_source': clearance['source']
                        }

                    all_payload_records.append(rec_entry)
                elif isinstance(item, str):
                    all_payload_records.append({
                        'id': f"api_{idx+1}",
                        'raw_payload': item,
                        'reg_number': 'N/A',
                        'student_name': item,
                        'program': 'N/A',
                        'acad_year': acad,
                        'semester': sem,
                        'status': 'CLEARED',
                        'examtype': examtype,
                        'is_db_matched': False
                    })

        clearance_filter_param = (request.query_params.get('clearance_level') or request.query_params.get('clearance') or '').strip().lower().replace('%', '')

        faculties_map = {}
        for student in students:
            clearance = check_student_clearance(student, acad=acad, sem=sem)
            eff_pct = clearance['tuition_paid_percentage']
            if clearance['is_exam_cleared'] or eff_pct >= 100.0:
                clevel = 100
            elif clearance['is_test_cleared'] or eff_pct >= 50.0:
                clevel = 50
            else:
                clevel = 0

            if clearance_filter_param:
                if clearance_filter_param in ['0', 'barred', 'uncleared'] and clevel != 0:
                    continue
                elif clearance_filter_param in ['50', 'tests'] and clevel != 50:
                    continue
                elif clearance_filter_param in ['100', 'cleared', 'exams'] and clevel != 100:
                    continue

            f_name = student.faculty.name if student.faculty else 'General / Unassigned'
            f_code = student.faculty.code if student.faculty else 'UNASSIGNED'
            if f_name not in faculties_map:
                faculties_map[f_name] = {'code': f_code, 'students': []}

            faculties_map[f_name]['students'].append({
                'id': student.id,
                'username': student.username,
                'full_name': student.get_full_name() or student.username,
                'email': student.email,
                'reg_number': student.reg_number or student.registration_number,
                'tuition_paid_percentage': eff_pct,
                'clearance_level': clevel,
                'is_exam_cleared': clearance['is_exam_cleared'],
                'is_test_cleared': clearance['is_test_cleared'],
                'is_api_cleared': clearance['is_api_cleared'],
                'clearance_source': clearance['source']
            })
        
        return Response({
            'faculties': faculties_map,
            'external_api_raw_records': cleared_api_records or [],
            'all_payload_records': all_payload_records,
            'external_api_count': len(cleared_api_records) if isinstance(cleared_api_records, list) else 0,
            'current_examtype': examtype,
            'exams_total_count': exams_count,
            'tests_total_count': tests_count,
            'acad_year': acad,
            'semester': sem,
            'clearance_level': clearance_filter_param or 'ALL'
        })

# 4b. Invitation Management ViewSet
class InvitationViewSet(viewsets.ModelViewSet):
    serializer_class = InvitationSerializer
    permission_classes = [permissions.IsAuthenticated, IsAdmin]

    def get_queryset(self):
        return Invitation.objects.all().order_by('-created_at')

    def perform_create(self, serializer):
        invitation = serializer.save(created_by=self.request.user)
        try:
            from django.core.mail import send_mail
            from django.conf import settings
            subject = "Official Invitation to CIU MyKampus Academic Portal"
            register_url = f"http://localhost:3000/login?invite={invitation.id}"
            message = (
                f"Dear Invitee,\n\n"
                f"You have been invited to join the Clarke International University (CIU) Academic Portal as a {invitation.get_role_display()}.\n\n"
                f"Your Unique Invitation Code: {invitation.id}\n\n"
                f"Please click the link below to complete your registration:\n{register_url}\n\n"
                f"Best regards,\nCIU Academic Administration"
            )
            send_mail(
                subject=subject,
                message=message,
                from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'CIU Portal Admin <noreply@ciu.ac.ug>'),
                recipient_list=[invitation.email],
                fail_silently=False
            )
            log_system_event(self.request.user, f"Invitation Email Sent to {invitation.email} (Code: {invitation.id})", level="INFO")
        except Exception as e:
            log_system_event(self.request.user, f"Failed to send invitation email to {invitation.email}: {str(e)}", level="WARNING")

    def perform_destroy(self, instance):
        email = instance.email
        token_id = str(instance.id)
        instance.delete()
        log_system_event(self.request.user, f"INVITATION_DELETED: Deleted invitation token for {email} (Token: {token_id})", level="AUDIT")

    @action(detail=False, methods=['get'], permission_classes=[permissions.AllowAny])
    def validate_code(self, request):
        code = request.query_params.get('code')
        if not code:
            return Response({'valid': False, 'message': 'Invitation code parameter required.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            invite = Invitation.objects.get(id=code, is_used=False)
            return Response({'valid': True, 'email': invite.email, 'role': invite.role})
        except (Invitation.DoesNotExist, ValueError):
            return Response({'valid': False, 'message': 'Invalid or expired token.'}, status=status.HTTP_400_BAD_REQUEST)

# 5. Faculty & Course Management ViewSets
class FacultyViewSet(viewsets.ModelViewSet):
    serializer_class = FacultySerializer

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return Faculty.objects.none()
        if user.role in ['dean', 'faculty_admin', 'faculty_secretary', 'lecturer', 'student']:
            return get_user_assigned_faculties(user).order_by('code')
        return Faculty.objects.all().order_by('code')

    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), (IsAdmin | IsFacultyAdmin)()]

    def perform_create(self, serializer):
        faculty = serializer.save()
        log_system_event(self.request.user, f"Faculty Created: {faculty.code} - {faculty.name}", level='INFO')

    def perform_update(self, serializer):
        faculty = serializer.save()
        log_system_event(self.request.user, f"Faculty Updated: {faculty.code} - {faculty.name}", level='INFO')

    def perform_destroy(self, instance):
        log_system_event(self.request.user, f"Faculty Deleted: {instance.code} - {instance.name}", level='WARNING')
        instance.delete()

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin])
    def assign_dean(self, request, pk=None):
        faculty = self.get_object()
        dean_id = request.data.get('dean_id')
        if not dean_id:
            faculty.dean = None
            faculty.save()
            log_system_event(request.user, f"Dean Unassigned from Faculty: {faculty.code}", level='INFO')
            return Response({'detail': f'Unassigned Dean from {faculty.name}.', 'faculty': FacultySerializer(faculty).data})
        try:
            dean = User.objects.get(id=dean_id, role='dean')
            faculty.dean = dean
            faculty.save()
            log_system_event(request.user, f"Assigned Dean {dean.username} to Faculty {faculty.code}", level='INFO')
            return Response({'detail': f'Assigned Dean {dean.get_full_name()} to {faculty.name}.', 'faculty': FacultySerializer(faculty).data})
        except User.DoesNotExist:
            return Response({'detail': 'Dean user not found.'}, status=status.HTTP_404_NOT_FOUND)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin])
    def assign_secretary(self, request, pk=None):
        faculty = self.get_object()
        secretary_id = request.data.get('secretary_id')
        if not secretary_id:
            old_secretary = faculty.secretary
            faculty.secretary = None
            faculty.save()
            if old_secretary:
                if old_secretary.faculty == faculty:
                    old_secretary.faculty = None
                    old_secretary.save(update_fields=['faculty'])
                old_secretary.assigned_faculties.remove(faculty)
            log_system_event(request.user, f"Faculty Secretary Unassigned from Faculty: {faculty.code}", level='INFO')
            return Response({'detail': f'Unassigned Faculty Secretary from {faculty.name}.', 'faculty': FacultySerializer(faculty).data})
        try:
            secretary = User.objects.get(id=secretary_id, role__in=['faculty_admin', 'faculty_secretary'])
            if faculty.secretary and faculty.secretary != secretary:
                old_sec = faculty.secretary
                if old_sec.faculty == faculty:
                    old_sec.faculty = None
                    old_sec.save(update_fields=['faculty'])
                old_sec.assigned_faculties.remove(faculty)
            Faculty.objects.filter(secretary=secretary).exclude(id=faculty.id).update(secretary=None)
            faculty.secretary = secretary
            faculty.save()
            secretary.faculty = faculty
            secretary.save(update_fields=['faculty'])
            secretary.assigned_faculties.set([faculty])
            log_system_event(request.user, f"Assigned Faculty Secretary {secretary.username} to Faculty {faculty.code}", level='INFO')
            return Response({'detail': f'Assigned Faculty Secretary {secretary.get_full_name()} to {faculty.name}.', 'faculty': FacultySerializer(faculty).data})
        except User.DoesNotExist:
            return Response({'detail': 'Faculty Secretary user not found.'}, status=status.HTTP_404_NOT_FOUND)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsFacultyAdmin])
    def assign_student(self, request, pk=None):
        faculty = self.get_object()
        user = request.user
        if user.role == 'faculty_admin' and faculty.secretary != user:
            return Response({'detail': 'Permission Denied: You can only assign students to your managed faculty.'}, status=status.HTTP_403_FORBIDDEN)
        
        student_id = request.data.get('student_id')
        course_ids = request.data.get('course_ids', [])
        year_of_study = request.data.get('year_of_study')
        semester = request.data.get('semester')
        if not student_id:
            return Response({'detail': 'student_id is required.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            student = User.objects.get(id=student_id, role='student')
            student.faculty = faculty
            if year_of_study is not None and str(year_of_study).isdigit():
                student.year_of_study = int(year_of_study)
            if semester is not None and str(semester).isdigit():
                student.semester = int(semester)
            if course_ids:
                courses = Course.objects.filter(id__in=course_ids)
                student.assigned_courses.set(courses)
            student.save()
            log_system_event(user, f"Assigned Student {student.username} (Year {student.year_of_study}, Sem {student.semester}) to Faculty {faculty.code}", level='INFO')
            return Response({'detail': f'Assigned student {student.get_full_name() or student.username} (Year {student.year_of_study}, Sem {student.semester}) to {faculty.name}.', 'student': UserSerializer(student).data})
        except User.DoesNotExist:
            return Response({'detail': 'Student user not found.'}, status=status.HTTP_404_NOT_FOUND)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsFacultyAdmin])
    def remove_student(self, request, pk=None):
        faculty = self.get_object()
        user = request.user
        if user.role == 'faculty_admin' and faculty.secretary != user:
            return Response({'detail': 'Permission Denied: You can only remove students from your managed faculty.'}, status=status.HTTP_403_FORBIDDEN)
        
        student_id = request.data.get('student_id')
        if not student_id:
            return Response({'detail': 'student_id is required.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            student = User.objects.get(id=student_id, role='student', faculty=faculty)
            student.faculty = None
            student.assigned_courses.clear()
            student.save()
            log_system_event(user, f"Removed Student {student.username} from Faculty {faculty.code}", level='INFO')
            return Response({'detail': f'Removed student {student.get_full_name() or student.username} from {faculty.name}.', 'student': UserSerializer(student).data})
        except User.DoesNotExist:
            return Response({'detail': 'Student not found in this faculty.'}, status=status.HTTP_404_NOT_FOUND)

class CourseViewSet(viewsets.ModelViewSet):
    serializer_class = CourseSerializer

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return Course.objects.none()
        qs = get_user_scoped_courses(user)

        faculty_param = self.request.query_params.get('faculty')
        if faculty_param and str(faculty_param).strip() and str(faculty_param).strip() != 'All':
            if str(faculty_param).strip().isdigit():
                qs = qs.filter(faculty_id=int(faculty_param.strip()))
            else:
                qs = qs.filter(
                    models.Q(faculty__code__iexact=str(faculty_param).strip()) |
                    models.Q(faculty__name__icontains=str(faculty_param).strip())
                )

        search_param = self.request.query_params.get('search') or self.request.query_params.get('name') or self.request.query_params.get('course_name')
        if search_param and str(search_param).strip():
            clean_search = str(search_param).strip()
            qs = qs.filter(
                models.Q(name__icontains=clean_search) |
                models.Q(code__icontains=clean_search)
            )

        return qs.select_related('faculty').prefetch_related('units').order_by('code')

    def get_permissions(self):
        if self.action in ['list', 'retrieve', 'units']:
            return [permissions.IsAuthenticated()]
        if self.action in ['bulk_delete', 'attach_units']:
            return [permissions.IsAuthenticated(), (IsAdmin | IsPlatformCoordinator | IsFacultyAdmin)()]
        return [permissions.IsAuthenticated(), (IsAdmin | IsFacultyAdmin)()]

    def perform_create(self, serializer):
        user = self.request.user
        if user.role in ['faculty_admin', 'faculty_secretary']:
            faculty = serializer.validated_data.get('faculty')
            assigned_facs = get_user_assigned_faculties(user)
            if faculty and faculty not in assigned_facs:
                raise serializers.ValidationError({"detail": "Permission Denied: You can only create courses for your assigned faculty."})
        course = serializer.save()
        log_system_event(user, f"Course Created: {course.code} - {course.name}", level='INFO')

    def perform_update(self, serializer):
        user = self.request.user
        if user.role in ['faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            if serializer.instance.faculty and serializer.instance.faculty not in assigned_facs:
                raise serializers.ValidationError({"detail": "Permission Denied: You cannot modify courses from other faculties."})
        course = serializer.save()
        log_system_event(user, f"Course Updated: {course.code} - {course.name}", level='INFO')

    def perform_destroy(self, instance):
        code = instance.code
        name = instance.name
        user = self.request.user
        super().perform_destroy(instance)
        log_system_event(user, f"Course Deleted: {code} - {name}", level='INFO')

    @action(detail=True, methods=['get'])
    def units(self, request, pk=None):
        course = self.get_object()
        units = course.units.all().order_by('year_of_study', 'code')
        return Response(CourseUnitSerializer(units, many=True).data)

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def enrolled_students(self, request, pk=None):
        course = self.get_object()
        user = request.user
        if user.role == 'student':
            return Response({'detail': 'Students cannot view enrolled student roster.'}, status=status.HTTP_403_FORBIDDEN)
        
        students = User.objects.filter(role='student').filter(
            models.Q(assigned_courses=course) |
            models.Q(course_applications__course=course, course_applications__status='approved') |
            (models.Q(faculty=course.faculty) if course.faculty else models.Q())
        ).distinct().order_by('first_name', 'last_name', 'username')

        data = [{
            'id': s.id,
            'username': s.username,
            'name': s.get_full_name() or s.username,
            'reg_number': s.registration_number,
            'year_of_study': s.year_of_study,
            'semester': s.semester,
            'academic_year': s.academic_year,
            'email': s.email
        } for s in students]
        return Response(data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsPlatformCoordinator | IsFacultyAdmin)])
    def attach_units(self, request, pk=None):
        course = self.get_object()
        user = request.user
        if user.role in ['faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            if course.faculty and course.faculty not in assigned_facs:
                return Response({'detail': 'Permission Denied: You cannot modify courses outside your assigned faculty.'}, status=status.HTTP_403_FORBIDDEN)

        action_type = request.data.get('action', 'attach')
        raw_unit_ids = request.data.get('unit_ids') or request.data.get('ids')
        if request.data.get('unit_id'):
            raw_unit_ids = [request.data.get('unit_id')]

        # Support quick unit creation attached directly to this course
        if not raw_unit_ids and request.data.get('code') and request.data.get('name'):
            code = request.data.get('code').strip().upper()
            name = request.data.get('name').strip()
            credit_units = int(request.data.get('credit_units', 3))
            year_of_study = int(request.data.get('year_of_study', 1))
            semester = int(request.data.get('semester', 1))
            new_unit = CourseUnit.objects.create(
                course=course,
                code=code,
                name=name,
                credit_units=credit_units,
                year_of_study=year_of_study,
                semester=semester
            )
            msg = f"Created and attached unit {new_unit.code} to course {course.code}."
            log_system_event(user, msg, level='INFO')
            return Response({
                'detail': msg,
                'unit': CourseUnitSerializer(new_unit).data,
                'units': CourseUnitSerializer(course.units.all().order_by('year_of_study', 'semester', 'code'), many=True).data
            }, status=status.HTTP_201_CREATED)

        if not raw_unit_ids or not isinstance(raw_unit_ids, list):
            return Response({'detail': 'Please provide unit_ids or new unit data (code, name).'}, status=status.HTTP_400_BAD_REQUEST)

        unit_ids = []
        for uid in raw_unit_ids:
            try:
                unit_ids.append(int(uid))
            except (ValueError, TypeError):
                pass

        if not unit_ids:
            return Response({'detail': 'No valid unit IDs provided.'}, status=status.HTTP_400_BAD_REQUEST)

        units = CourseUnit.objects.filter(id__in=unit_ids)
        if units.count() == 0:
            return Response({'detail': 'No matching course units found.'}, status=status.HTTP_404_NOT_FOUND)

        if user.role in ['faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            if units.exclude(course__faculty__in=assigned_facs).exists():
                return Response({'detail': 'Permission Denied: You cannot modify course units outside your assigned faculty.'}, status=status.HTTP_403_FORBIDDEN)

        if action_type == 'detach':
            target_course_id = request.data.get('target_course_id')
            if target_course_id:
                try:
                    target_course = Course.objects.get(id=int(target_course_id))
                    if user.role in ['faculty_admin', 'faculty_secretary']:
                        assigned_facs = get_user_assigned_faculties(user)
                        if target_course.faculty and target_course.faculty not in assigned_facs:
                            return Response({'detail': 'Permission Denied: Target course outside your assigned faculty.'}, status=status.HTTP_403_FORBIDDEN)
                    units.update(course=target_course)
                    msg = f"Reassigned {units.count()} unit(s) from {course.code} to {target_course.code}."
                except Course.DoesNotExist:
                    return Response({'detail': 'Target course not found.'}, status=status.HTTP_404_NOT_FOUND)
            else:
                count_det = units.count()
                unit_codes = list(units.values_list('code', flat=True))
                units.delete()
                msg = f"Detached/deleted {count_det} unit(s) ({', '.join(unit_codes)}) from {course.code}."
            log_system_event(user, msg, level='INFO')
            return Response({
                'detail': msg,
                'units': CourseUnitSerializer(course.units.all().order_by('year_of_study', 'code'), many=True).data
            })
        else:
            units.update(course=course)
            unit_codes = list(units.values_list('code', flat=True))
            msg = f"Successfully attached {units.count()} unit(s) ({', '.join(unit_codes)}) to course {course.code}."
            log_system_event(user, msg, level='INFO')
            return Response({
                'detail': msg,
                'units': CourseUnitSerializer(course.units.all().order_by('year_of_study', 'code'), many=True).data
            })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsPlatformCoordinator | IsFacultyAdmin)])
    def bulk_delete(self, request):
        user = request.user
        if user.role not in ['admin', 'platform_coordinator', 'faculty_admin', 'faculty_secretary'] and not user.is_superuser:
            return Response(
                {'detail': 'Permission Denied: Only authorized administrators and faculty secretaries can delete courses in bulk.'},
                status=status.HTTP_403_FORBIDDEN
            )
        raw_ids = request.data.get('course_ids') or request.data.get('ids', [])
        faculty_id = request.data.get('faculty_id') or request.data.get('faculty')

        if not raw_ids and not faculty_id:
            return Response(
                {'detail': 'Please provide course_ids or faculty_id to delete.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        course_ids = []
        if isinstance(raw_ids, list):
            for item in raw_ids:
                try:
                    course_ids.append(int(item))
                except (ValueError, TypeError):
                    pass

        courses_to_delete = Course.objects.all()
        if faculty_id:
            if str(faculty_id).isdigit():
                courses_to_delete = courses_to_delete.filter(faculty_id=int(faculty_id))
            else:
                courses_to_delete = courses_to_delete.filter(faculty__code__iexact=str(faculty_id).strip())

        if course_ids:
            courses_to_delete = courses_to_delete.filter(id__in=course_ids)

        if user.role in ['faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            if courses_to_delete.exclude(faculty__in=assigned_facs).exists():
                return Response(
                    {'detail': 'Permission Denied: You cannot delete courses outside your assigned faculty.'},
                    status=status.HTTP_403_FORBIDDEN
                )

        count = courses_to_delete.count()
        if count == 0:
            return Response({'detail': 'No matching courses found to delete.'}, status=status.HTTP_404_NOT_FOUND)

        course_codes = list(courses_to_delete.values_list('code', flat=True))
        deleted_count, _ = courses_to_delete.delete()
        msg = f"{user.username} deleted {count} course(s) in bulk: {', '.join(course_codes[:10])}{'...' if len(course_codes) > 10 else ''}."
        log_system_event(user, "BULK_COURSE_DELETE_SUCCESS", level="AUDIT", details=msg)
        return Response({
            'detail': f'Successfully deleted {count} course(s).',
            'count': count,
            'deleted_codes': course_codes
        })

class CourseUnitViewSet(viewsets.ModelViewSet):
    serializer_class = CourseUnitSerializer

    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.IsAuthenticated()]
        if self.action in ['sample_csv', 'sample_excel', 'sample_file']:
            return [permissions.AllowAny()]
        if self.action in ['update', 'partial_update', 'destroy', 'bulk_delete']:
            return [permissions.IsAuthenticated(), IsStrictSystemAdmin()]
        if self.action in ['upload_csv', 'bulk_upload', 'assign_lecturer', 'bulk_assign_lecturer']:
            return [permissions.IsAuthenticated(), (IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsDean | IsRegistrar)()]
        return [permissions.IsAuthenticated(), (IsAdmin | IsPlatformCoordinator | IsFacultyAdmin)()]

    def perform_content_negotiation(self, request, force=False):
        if self.action in ['sample_csv', 'sample_excel', 'sample_file']:
            from rest_framework.renderers import JSONRenderer
            return (JSONRenderer(), 'application/json')
        return super().perform_content_negotiation(request, force=force)

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return CourseUnit.objects.none()
        qs = get_user_scoped_course_units(user)

        faculty_param = self.request.query_params.get('faculty')
        if faculty_param and str(faculty_param).strip() and str(faculty_param).strip() != 'All':
            if str(faculty_param).strip().isdigit():
                qs = qs.filter(course__faculty_id=int(faculty_param.strip()))
            else:
                qs = qs.filter(course__faculty__code__iexact=str(faculty_param).strip())

        course_param = self.request.query_params.get('course')
        if course_param and str(course_param).strip() and str(course_param).strip() != 'All':
            if str(course_param).strip().isdigit():
                qs = qs.filter(course_id=int(course_param.strip()))
            else:
                qs = qs.filter(course__code__iexact=str(course_param).strip())

        year_param = self.request.query_params.get('year_of_study') or self.request.query_params.get('year')
        if year_param and str(year_param).strip() and str(year_param).strip() not in ['All', 'ALL']:
            try:
                qs = qs.filter(year_of_study=int(year_param.strip()))
            except (ValueError, TypeError):
                pass

        semester_param = self.request.query_params.get('semester') or self.request.query_params.get('sem')
        if semester_param and str(semester_param).strip() and str(semester_param).strip() not in ['All', 'ALL']:
            try:
                qs = qs.filter(semester=int(semester_param.strip()))
            except (ValueError, TypeError):
                pass

        lecturer_param = self.request.query_params.get('lecturer') or self.request.query_params.get('lecturer_id')
        if lecturer_param and str(lecturer_param).strip() and str(lecturer_param).strip() != 'All':
            if str(lecturer_param).strip().isdigit():
                qs = qs.filter(lecturers__id=int(lecturer_param.strip()))
            else:
                qs = qs.filter(
                    models.Q(lecturers__username__iexact=str(lecturer_param).strip()) |
                    models.Q(lecturers__first_name__icontains=str(lecturer_param).strip()) |
                    models.Q(lecturers__last_name__icontains=str(lecturer_param).strip())
                )
        search_param = self.request.query_params.get('search') or self.request.query_params.get('q') or self.request.query_params.get('unit_name')
        if search_param and str(search_param).strip():
            clean_s = str(search_param).strip()
            qs = qs.filter(
                models.Q(name__icontains=clean_s) |
                models.Q(code__icontains=clean_s)
            )

        name_param = self.request.query_params.get('name')
        if name_param and str(name_param).strip():
            qs = qs.filter(name__icontains=str(name_param).strip())

        code_param = self.request.query_params.get('code')
        if code_param and str(code_param).strip():
            qs = qs.filter(code__icontains=str(code_param).strip())

        return qs.select_related('course', 'course__faculty').prefetch_related('lecturers').order_by('year_of_study', 'semester', 'code')

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsDean])
    def assign_lecturer(self, request, pk=None):
        unit = self.get_object()
        lecturer_id = request.data.get('lecturer_id')
        action_type = request.data.get('action', 'assign')
        if not lecturer_id:
            return Response({'detail': 'lecturer_id is required.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            lecturer = User.objects.get(id=int(lecturer_id))
            if request.user.role in ['faculty_admin', 'dean']:
                user_facs = get_user_assigned_faculties(request.user)
                if unit.course and unit.course.faculty and unit.course.faculty not in user_facs:
                    return Response({
                        'detail': f"Permission Denied: Course unit {unit.code} does not belong to your managed faculty."
                    }, status=status.HTTP_403_FORBIDDEN)

            if action_type == 'unassign':
                unit.lecturers.remove(lecturer)
                msg = f'Unassigned lecturer {lecturer.get_full_name() or lecturer.username} from {unit.code}.'
            else:
                unit.lecturers.add(lecturer)
                if unit.course and unit.course.faculty:
                    lecturer.assigned_faculties.add(unit.course.faculty)
                msg = f'Assigned lecturer {lecturer.get_full_name() or lecturer.username} to {unit.code}.'
            log_system_event(request.user, msg, level='INFO')
            return Response({'detail': msg, 'unit': CourseUnitSerializer(unit).data})
        except User.DoesNotExist:
            return Response({'detail': 'Lecturer user not found.'}, status=status.HTTP_404_NOT_FOUND)
        except (ValueError, TypeError):
            return Response({'detail': 'Invalid lecturer_id format.'}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsDean])
    def bulk_assign_lecturer(self, request):
        raw_unit_ids = request.data.get('unit_ids') or request.data.get('course_unit_ids') or request.data.get('ids') or []
        lecturer_id = request.data.get('lecturer_id')
        action_type = request.data.get('action', 'assign')

        if not raw_unit_ids:
            return Response({'detail': 'Please select at least one course unit.'}, status=status.HTTP_400_BAD_REQUEST)
        if not lecturer_id:
            return Response({'detail': 'Please select a lecturer.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            lecturer = User.objects.get(id=int(lecturer_id), role='lecturer')
        except User.DoesNotExist:
            return Response({'detail': 'Lecturer not found.'}, status=status.HTTP_404_NOT_FOUND)
        except (ValueError, TypeError):
            return Response({'detail': 'Invalid lecturer ID format.'}, status=status.HTTP_400_BAD_REQUEST)

        unit_ids = [int(u) for u in raw_unit_ids if str(u).isdigit()]
        units = CourseUnit.objects.filter(id__in=unit_ids)
        if request.user.role in ['faculty_admin', 'dean']:
            user_facs = get_user_assigned_faculties(request.user)
            units = units.filter(course__faculty__in=user_facs)

        count = units.count()
        if count == 0:
            return Response({'detail': 'No authorized course units found to update.'}, status=status.HTTP_404_NOT_FOUND)

        for u in units:
            if action_type == 'unassign':
                u.lecturers.remove(lecturer)
            else:
                u.lecturers.add(lecturer)
                if u.course and u.course.faculty:
                    lecturer.assigned_faculties.add(u.course.faculty)

        lec_name = lecturer.get_full_name() or lecturer.username
        verb = "unassigned from" if action_type == 'unassign' else "assigned to"
        msg = f"Successfully {verb} {count} course unit(s) for lecturer {lec_name} (@{lecturer.username})."
        log_system_event(request.user, "BULK_LECTURER_UNIT_ASSIGN_SUCCESS", level='AUDIT', details=msg)
        return Response({
            'detail': msg,
            'count': count,
            'action': action_type,
            'lecturer_id': lecturer.id,
            'lecturer_name': lec_name
        })

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def enrolled_students(self, request, pk=None):
        unit = self.get_object()
        user = request.user
        if user.role == 'student':
            return Response({'detail': 'Students cannot view enrolled student roster.'}, status=status.HTTP_403_FORBIDDEN)
        
        students = User.objects.filter(role='student').filter(
            models.Q(assigned_courses=unit.course) |
            models.Q(course_applications__course=unit.course, course_applications__status='approved') |
            (models.Q(faculty=unit.course.faculty) if unit.course.faculty else models.Q())
        ).distinct().order_by('first_name', 'last_name', 'username')

        data = [{
            'id': s.id,
            'username': s.username,
            'name': s.get_full_name() or s.username,
            'reg_number': s.registration_number,
            'year_of_study': s.year_of_study,
            'semester': s.semester,
            'academic_year': s.academic_year,
            'email': s.email
        } for s in students]
        return Response(data)

    def perform_update(self, serializer):
        user = self.request.user
        if user.role != 'admin' and not user.is_superuser:
            raise serializers.ValidationError({"detail": "Permission Denied: All course unit deletion or edits can only be done by the system admin."})
        unit = serializer.save()
        log_system_event(user, f"Course Unit Updated: {unit.code} - {unit.name}", level='INFO')

    def perform_destroy(self, instance):
        user = self.request.user
        if user.role != 'admin' and not user.is_superuser:
            raise serializers.ValidationError({"detail": "Permission Denied: All course unit deletion or edits can only be done by the system admin."})
        code = instance.code
        name = instance.name
        super().perform_destroy(instance)
        log_system_event(user, f"Course Unit Deleted: {code} - {name}", level='INFO')

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsStrictSystemAdmin])
    def bulk_delete(self, request):
        user = request.user
        if user.role != 'admin' and not user.is_superuser:
            return Response(
                {'detail': 'Permission Denied: All course unit deletion or edits can only be done by the system admin.'},
                status=status.HTTP_403_FORBIDDEN
            )
        raw_ids = request.data.get('unit_ids') or request.data.get('course_unit_ids') or request.data.get('ids', [])
        faculty_id = request.data.get('faculty_id') or request.data.get('faculty')
        course_id = request.data.get('course_id') or request.data.get('course')

        if not raw_ids and not faculty_id and not course_id:
            return Response(
                {'detail': 'Please provide unit_ids, faculty_id, or course_id to delete.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        unit_ids = []
        if isinstance(raw_ids, list):
            for item in raw_ids:
                try:
                    unit_ids.append(int(item))
                except (ValueError, TypeError):
                    pass

        units_to_delete = CourseUnit.objects.all()
        if faculty_id:
            if str(faculty_id).isdigit():
                units_to_delete = units_to_delete.filter(course__faculty_id=int(faculty_id))
            else:
                units_to_delete = units_to_delete.filter(course__faculty__code__iexact=str(faculty_id).strip())

        if course_id:
            if str(course_id).isdigit():
                units_to_delete = units_to_delete.filter(course_id=int(course_id))
            else:
                units_to_delete = units_to_delete.filter(course__code__iexact=str(course_id).strip())

        if unit_ids:
            units_to_delete = units_to_delete.filter(id__in=unit_ids)

        if user.role in ['faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            if units_to_delete.exclude(course__faculty__in=assigned_facs).exists():
                return Response(
                    {'detail': 'Permission Denied: You cannot delete course units outside your assigned faculty.'},
                    status=status.HTTP_403_FORBIDDEN
                )

        count = units_to_delete.count()
        if count == 0:
            return Response({'detail': 'No matching course units found to delete.'}, status=status.HTTP_404_NOT_FOUND)

        unit_codes = list(units_to_delete.values_list('code', flat=True))
        deleted_count, _ = units_to_delete.delete()
        msg = f"{user.username} deleted {count} course unit(s) in bulk: {', '.join(unit_codes[:10])}{'...' if len(unit_codes) > 10 else ''}."
        log_system_event(user, "BULK_COURSE_UNIT_DELETE_SUCCESS", level="AUDIT", details=msg)
        return Response({
            'detail': f'Successfully deleted {count} course unit(s).',
            'count': count,
            'deleted_codes': unit_codes
        })

    @action(detail=False, methods=['post'], url_path='bulk_upload', permission_classes=[permissions.IsAuthenticated, IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsDean | IsRegistrar])
    def bulk_upload(self, request):
        uploaded_file = request.FILES.get('file') or request.FILES.get('excel_file') or request.FILES.get('csv_file')
        raw_content = request.data.get('content') or request.data.get('csv_text') or request.data.get('csv_content')
        default_course_code = request.data.get('course_code') or request.data.get('default_course_code')
        default_faculty_code = request.data.get('faculty_code') or request.data.get('faculty_id') or request.data.get('faculty')

        if not uploaded_file and not raw_content:
            return Response({'detail': 'Please upload an Excel (.xlsx, .xls) or CSV (.csv) file.'}, status=status.HTTP_400_BAD_REQUEST)

        rows = parse_tabular_file(uploaded_file=uploaded_file, raw_content=raw_content)
        if not rows:
            return Response({'detail': 'No course unit records found in uploaded file.'}, status=status.HTTP_400_BAD_REQUEST)

        # Resolve default faculty & course if provided in request
        default_faculty = None
        if default_faculty_code:
            default_faculty = Faculty.objects.filter(
                models.Q(code__iexact=str(default_faculty_code).strip()) |
                models.Q(name__icontains=str(default_faculty_code).strip()) |
                models.Q(id=int(default_faculty_code) if str(default_faculty_code).isdigit() else 0)
            ).first()

        default_course = None
        if default_course_code:
            default_course = Course.objects.filter(
                models.Q(code__iexact=str(default_course_code).strip()) |
                models.Q(name__icontains=str(default_course_code).strip()) |
                models.Q(id=int(default_course_code) if str(default_course_code).isdigit() else 0)
            ).first()

        created_count = 0
        updated_count = 0
        duplicate_count = 0
        courses_created = 0
        total_rows = 0
        seen_signatures = set()
        created_units_summary = []

        for row in rows:
            raw_code = ''
            raw_name = ''
            raw_course_code = ''
            raw_course_name = ''
            raw_faculty_ref = ''
            raw_cu = ''
            raw_yos = ''
            raw_sem = ''
            raw_lecturer = ''

            for k, v in row.items():
                k_clean = str(k).strip().lower()
                val_str = str(v).strip() if v is not None else ''

                if any(x in k_clean for x in ['unit code', 'course unit code', 'cu code']) or (k_clean == 'code'):
                    raw_code = raw_code or val_str
                elif any(x in k_clean for x in ['unit name', 'course unit name', 'unit title', 'subject']) or (k_clean in ['title', 'unit']):
                    raw_name = raw_name or val_str
                elif any(x in k_clean for x in ['course code', 'program code', 'program', 'degree code', 'prog']):
                    raw_course_code = raw_course_code or val_str
                elif any(x in k_clean for x in ['course name', 'program name', 'degree name']):
                    raw_course_name = raw_course_name or val_str
                elif any(x in k_clean for x in ['faculty code', 'faculty', 'school', 'department']):
                    raw_faculty_ref = raw_faculty_ref or val_str
                elif any(x in k_clean for x in ['credit unit', 'credit units', 'credits', 'cu']):
                    raw_cu = raw_cu or val_str
                elif any(x in k_clean for x in ['year of study', 'year', 'yos', 'level']):
                    raw_yos = raw_yos or val_str
                elif any(x in k_clean for x in ['semester', 'sem', 'term']):
                    raw_sem = raw_sem or val_str
                elif any(x in k_clean for x in ['lecturer', 'instructor', 'teacher', 'staff']):
                    raw_lecturer = raw_lecturer or val_str

            # Fallback for standard curriculum format: "Year, Semester, Course Code, Course Name, Credit Units"
            if not raw_code:
                for k, v in row.items():
                    k_clean = str(k).strip().lower()
                    if 'code' in k_clean and v and not any(x in k_clean for x in ['faculty', 'user']):
                        raw_code = str(v).strip()
                        break
            if not raw_name:
                for k, v in row.items():
                    k_clean = str(k).strip().lower()
                    if 'name' in k_clean and v and not any(x in k_clean for x in ['faculty', 'user', 'employee']):
                        raw_name = str(v).strip()
                        break

            if not raw_code or not raw_name:
                continue

            total_rows += 1

            # Credit units parsing
            try:
                cu_val = int(float(raw_cu)) if raw_cu else 3
            except (ValueError, TypeError):
                cu_val = 3

            # Year of study parsing
            try:
                cleaned_yr = re.sub(r'[^\d]', '', str(raw_yos))
                yr_val = int(cleaned_yr) if cleaned_yr and int(cleaned_yr) in [1, 2, 3, 4] else 1
            except (ValueError, TypeError):
                yr_val = 1

            # Semester parsing
            try:
                cleaned_sem = re.sub(r'[^\d]', '', str(raw_sem))
                sem_val = int(cleaned_sem) if cleaned_sem and int(cleaned_sem) in [1, 2] else 1
            except (ValueError, TypeError):
                sem_val = 1

            # 1. Resolve Faculty
            target_faculty = None
            if raw_faculty_ref:
                target_faculty = (Faculty.objects.filter(code__iexact=raw_faculty_ref).first() or
                                  Faculty.objects.filter(name__iexact=raw_faculty_ref).first() or
                                  Faculty.objects.filter(name__icontains=raw_faculty_ref).first())
                if not target_faculty and len(raw_faculty_ref) <= 20:
                    target_faculty = Faculty.objects.create(code=raw_faculty_ref.upper().strip(), name=raw_faculty_ref.strip())
            if not target_faculty and default_faculty:
                target_faculty = default_faculty

            # 2. Resolve Course
            target_course = None
            if raw_course_code:
                target_course = (Course.objects.filter(code__iexact=raw_course_code).first() or
                                 Course.objects.filter(name__iexact=raw_course_code).first() or
                                 Course.objects.filter(code__icontains=raw_course_code).first())
            if not target_course and raw_course_name:
                target_course = (Course.objects.filter(name__iexact=raw_course_name).first() or
                                 Course.objects.filter(name__icontains=raw_course_name).first())

            # Auto-create Course if course code provided but does not exist
            if not target_course and raw_course_code:
                target_course = Course.objects.create(
                    code=raw_course_code.upper().strip(),
                    name=raw_course_name or raw_course_code.upper().strip(),
                    faculty=target_faculty
                )
                courses_created += 1

            if not target_course and default_course:
                target_course = default_course

            # Link Course to Faculty if Course exists without faculty
            if target_course and target_faculty and not target_course.faculty:
                target_course.faculty = target_faculty
                target_course.save()

            # If still no course, infer from unit code prefix or faculty
            if not target_course:
                match = re.match(r'^([A-Za-z]+)', raw_code.strip())
                if match:
                    prefix = match.group(1).upper()
                    target_course = Course.objects.filter(code__istartswith=prefix).first()

                if not target_course:
                    if target_faculty:
                        target_course = Course.objects.filter(faculty=target_faculty).first()
                        if not target_course:
                            target_course = Course.objects.create(
                                code=f"{target_faculty.code}2026",
                                name=f"{target_faculty.name} General Program",
                                faculty=target_faculty
                            )
                            courses_created += 1
                    else:
                        target_course = Course.objects.first()

            if not target_course:
                continue

            # Deduplication in current batch
            batch_key = (raw_code.upper().strip(), target_course.id)
            if batch_key in seen_signatures:
                duplicate_count += 1
                continue
            seen_signatures.add(batch_key)

            # Resolve Lecturer if provided
            lecturer_obj = None
            if raw_lecturer:
                lecturer_obj = (User.objects.filter(role='lecturer', email__iexact=raw_lecturer).first() or
                                User.objects.filter(role='lecturer', username__iexact=raw_lecturer).first() or
                                User.objects.filter(email__iexact=raw_lecturer).first() or
                                User.objects.filter(username__iexact=raw_lecturer).first())

            existing_unit = CourseUnit.objects.filter(code__iexact=raw_code, course=target_course).first()
            if existing_unit:
                existing_unit.name = raw_name
                existing_unit.credit_units = cu_val
                existing_unit.year_of_study = yr_val
                existing_unit.semester = sem_val
                existing_unit.save()
                if lecturer_obj:
                    existing_unit.lecturers.add(lecturer_obj)
                updated_count += 1
                created_units_summary.append({
                    'code': existing_unit.code,
                    'name': existing_unit.name,
                    'course': target_course.code,
                    'year_of_study': yr_val,
                    'semester': sem_val,
                    'faculty': target_course.faculty.code if target_course.faculty else None,
                    'action': 'updated'
                })
            else:
                new_unit = CourseUnit.objects.create(
                    code=raw_code.upper().strip(),
                    name=raw_name,
                    course=target_course,
                    credit_units=cu_val,
                    year_of_study=yr_val,
                    semester=sem_val
                )
                if lecturer_obj:
                    new_unit.lecturers.add(lecturer_obj)
                created_count += 1
                created_units_summary.append({
                    'code': new_unit.code,
                    'name': new_unit.name,
                    'course': target_course.code,
                    'year_of_study': yr_val,
                    'semester': sem_val,
                    'faculty': target_course.faculty.code if target_course.faculty else None,
                    'action': 'created'
                })

        msg = f"Course unit bulk import: {created_count} created, {updated_count} updated, {duplicate_count} duplicate rows ignored ({courses_created} courses auto-linked)."
        log_system_event(request.user, "COURSE_UNITS_BULK_UPLOAD_SUCCESS", level='INFO', details=msg)
        return Response({
            'detail': msg,
            'created_count': created_count,
            'updated_count': updated_count,
            'duplicate_count': duplicate_count,
            'courses_created': courses_created,
            'count': created_count + updated_count,
            'total_rows': total_rows,
            'units': created_units_summary[:50]
        })

    @action(detail=False, methods=['post'], url_path='upload_csv', permission_classes=[permissions.IsAuthenticated, IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsDean | IsRegistrar])
    def upload_csv(self, request):
        return self.bulk_upload(request)

    @action(detail=False, methods=['get'])
    def sample_file(self, request):
        fmt = request.query_params.get('format', 'csv').lower().strip()
        headers = ['Unit Code', 'Unit Name', 'Course Code', 'Course Name', 'Faculty Code', 'Year of Study', 'Semester', 'Credit Units', 'Lecturer Email']
        sample_rows = [
            ['BIT2104', 'Cloud Infrastructure Systems', 'BIT2026', 'BSc. Computer Information Technology', 'FST', 2, 1, 4, 'jizudi@ciu.ac.ug'],
            ['BIT2105', 'Cybersecurity & Cryptography Principles', 'BIT2026', 'BSc. Computer Information Technology', 'FST', 2, 2, 3, 'jtumwebaze@ciu.ac.ug'],
            ['BSE2201', 'Software Architecture & Design', 'BSE2026', 'BSc. Software Engineering', 'FST', 2, 1, 4, 'bkibwika@ciu.ac.ug'],
            ['BSN1101', 'Foundations of Nursing Care', 'BSN2026', 'BSc. Nursing Sciences', 'FHS', 1, 1, 3, 'dmugele@ciu.ac.ug'],
            ['BML1101', 'Laboratory Instrumentation & Quality', 'BML2026', 'BSc. Medical Laboratory Science', 'IAH', 1, 2, 4, 'skirya@ciu.ac.ug'],
            ['BPH1101', 'Principles of Epidemiology & Biostatistics', 'BPH2026', 'BSc. Public Health', 'SOPH', 1, 1, 3, 'pkihembo@ciu.ac.ug'],
        ]
        if fmt in ['xlsx', 'excel', 'xls']:
            return generate_excel_response('sample_course_units.xlsx', headers, sample_rows, sheet_title="Course Units Allocation")
        return generate_csv_response('sample_course_units.csv', headers, sample_rows)

    @action(detail=False, methods=['get'])
    def sample_csv(self, request):
        return self.sample_file(request)

    @action(detail=False, methods=['get'])
    def sample_excel(self, request):
        headers = ['Unit Code', 'Unit Name', 'Course Code', 'Course Name', 'Faculty Code', 'Year of Study', 'Semester', 'Credit Units', 'Lecturer Email']
        sample_rows = [
            ['BIT2104', 'Cloud Infrastructure Systems', 'BIT2026', 'BSc. Computer Information Technology', 'FST', 2, 1, 4, 'jizudi@ciu.ac.ug'],
            ['BIT2105', 'Cybersecurity & Cryptography Principles', 'BIT2026', 'BSc. Computer Information Technology', 'FST', 2, 2, 3, 'jtumwebaze@ciu.ac.ug'],
            ['BSE2201', 'Software Architecture & Design', 'BSE2026', 'BSc. Software Engineering', 'FST', 2, 1, 4, 'bkibwika@ciu.ac.ug'],
            ['BSN1101', 'Foundations of Nursing Care', 'BSN2026', 'BSc. Nursing Sciences', 'FHS', 1, 1, 3, 'dmugele@ciu.ac.ug'],
            ['BML1101', 'Laboratory Instrumentation & Quality', 'BML2026', 'BSc. Medical Laboratory Science', 'IAH', 1, 2, 4, 'skirya@ciu.ac.ug'],
            ['BPH1101', 'Principles of Epidemiology & Biostatistics', 'BPH2026', 'BSc. Public Health', 'SOPH', 1, 1, 3, 'pkihembo@ciu.ac.ug'],
        ]
        return generate_excel_response('sample_course_units.xlsx', headers, sample_rows, sheet_title="Course Units Allocation")


# 6. Applications ViewSet
class ApplicationViewSet(viewsets.ModelViewSet):
    serializer_class = ApplicationSerializer

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return Application.objects.none()
        if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            return Application.objects.filter(
                models.Q(course__faculty__in=assigned_facs) | models.Q(student__faculty__in=assigned_facs)
            ).distinct().order_by('-applied_at')
        elif user.role in ['admin', 'dvc', 'vc', 'registrar']:
            return Application.objects.all().order_by('-applied_at')
        elif user.role == 'lecturer':
            lecturer_courses = get_user_scoped_courses(user)
            return Application.objects.filter(course__in=lecturer_courses).distinct().order_by('-applied_at')
        return Application.objects.filter(student=user).order_by('-applied_at')

    def perform_create(self, serializer):
        serializer.save(student=self.request.user, status='pending')

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsFacultyAdmin])
    def review(self, request, pk=None):
        application = self.get_object()
        serializer = ApplicationReviewSerializer(application, data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(ApplicationSerializer(application).data)

SAMPLE_EXAM_QUESTION_PAPER_TEMPLATE = """================================================================================
CLARKE INTERNATIONAL UNIVERSITY (CIU)
OFFICIAL EXAMINATION QUESTION PAPER UPLOAD TEMPLATE (.TXT)
================================================================================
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
MARKING GUIDE: Award 2.5 marks for each informed consent element: competence, disclosure, understanding, and voluntariness (10 marks); 5 marks for 5 moments of hand hygiene and 5 marks for PPE selection and disposal (10 marks).
"""


def parse_rich_exam_txt(raw_text, image_map=None):
    """
    Parses both standard Aiken MCQ text files and rich CIU Exam Studio .txt templates
    containing Sections (A, B, C, D), Candidate Instructions, Calculations/Formulas,
    Tabular Data (pipe tables), Image Uploads/References, Sub-parts (a, b, c), and Marking Guides.
    """
    if not raw_text:
        return {'instructions': '', 'sections_config': [], 'questions': []}

    image_map = image_map or {}
    lines = raw_text.splitlines()
    questions = []
    sections_config = []
    seen_sections = {}
    paper_instructions_lines = []
    parsed_pass_mark = None

    current_section = 'A'
    in_paper_instructions = False

    def make_empty_q(sec_code='A'):
        return {
            'section': sec_code,
            'question_number': '',
            'question_type': '',
            'question_text': '',
            'points': 1.0,
            'points_explicit': False,
            'option_a': '',
            'option_b': '',
            'option_c': '',
            'option_d': '',
            'correct_answer': '',
            'guidelines': '',
            'formula_data': '',
            'image_data': '',
            'image_caption': '',
            'table_data': None,
            'sub_parts': [],
            'allow_student_calculation': False,
            'allow_student_table': False,
            'allow_student_graph': False,
        }

    curr_q = make_empty_q(current_section)
    state = 'text'

    separator_re = re.compile(r'^[=\-\*_]{5,}$')
    section_re = re.compile(
        r'^(?:SECTION\s+([A-Da-d])|\[SECTION\s*:\s*([A-Da-d])\])\s*(?:[:\-–\|]\s*(.*))?$',
        re.IGNORECASE
    )
    sec_instr_re = re.compile(r'^(?:SECTION\s+INSTRUCTIONS|Instructions)\s*:\s*(.*)$', re.IGNORECASE)
    paper_instr_re = re.compile(r'^(?:CANDIDATE\s+INSTRUCTIONS|GENERAL\s+INSTRUCTIONS|INSTRUCTIONS)\s*:\s*(.*)$', re.IGNORECASE)

    q_header_explicit_re = re.compile(
        r'^(?:Question|Q)\s*(\d+[a-zA-Z]?)\s*[\.\):\-]?\s*(.*)$',
        re.IGNORECASE
    )
    q_header_numbered_re = re.compile(r'^(\d+)[\.\)]\s+(.*)$')

    option_re = re.compile(r'^([A-Da-d])[\.\)]\s*(.*)$')
    answer_re = re.compile(r'^(?:ANSWER|Ans|Correct\s+Answer)\s*:\s*([A-Da-d])', re.IGNORECASE)
    subpart_re = re.compile(r'^\(([a-z]|[ivx]+)\)\s+(.*)$', re.IGNORECASE)

    type_line_re = re.compile(r'^(?:\[\s*)?(?:TYPE|QUESTION_TYPE)\s*:\s*(.*?)(?:\s*\])?$', re.IGNORECASE)
    marks_line_re = re.compile(r'^(?:\[\s*)?(?:MARKS|POINTS|SCORE)\s*:\s*(\d+(?:\.\d+)?)(?:\s*(?:Marks?|Pts?|Points?))?(?:\s*\])?$', re.IGNORECASE)
    formula_line_re = re.compile(r'^(?:\[\s*)?(?:FORMULA|GIVEN|PARAMETERS|Formula\s*/\s*Reference)\s*:\s*(.*?)(?:\s*\])?$', re.IGNORECASE)
    image_line_re = re.compile(r'^(?:\[\s*)?(?:IMAGE|DIAGRAM|FIGURE|IMAGE_DATA)\s*:\s*(.*?)(?:\s*\])?$', re.IGNORECASE)
    caption_line_re = re.compile(r'^(?:\[\s*)?(?:IMAGE_CAPTION|CAPTION|FIGURE_CAPTION)\s*:\s*(.*?)(?:\s*\])?$', re.IGNORECASE)
    table_title_re = re.compile(r'^(?:\[\s*)?(?:TABLE_TITLE|TABLE)\s*:\s*(.*?)(?:\s*\])?$', re.IGNORECASE)
    guidelines_re = re.compile(r'^(?:\[\s*)?(?:MARKING\s+GUIDE|MARKING\s+SCHEME|GUIDELINES|RUBRIC|EXPECTED\s+ANSWER)\s*:\s*(.*?)(?:\s*\])?$', re.IGNORECASE)
    allow_calc_re = re.compile(r'^(?:\[\s*)?ALLOW_STUDENT_CALCULATION\s*:\s*(YES|TRUE|1|NO|FALSE|0)(?:\s*\])?$', re.IGNORECASE)
    allow_table_re = re.compile(r'^(?:\[\s*)?ALLOW_STUDENT_TABLE\s*:\s*(YES|TRUE|1|NO|FALSE|0)(?:\s*\])?$', re.IGNORECASE)
    allow_graph_re = re.compile(r'^(?:\[\s*)?(?:ALLOW_STUDENT_GRAPH|ALLOW_GRAPH|ENABLE_GRAPH)\s*:\s*(YES|TRUE|1|NO|FALSE|0)(?:\s*\])?$', re.IGNORECASE)

    def normalize_q_type(raw_t):
        t = (raw_t or '').strip().lower()
        if any(k in t for k in ['mcq', 'multiple', 'choice', 'objective']):
            return 'mcq'
        if any(k in t for k in ['calc', 'formula', 'math', 'quant']):
            return 'calculation'
        if any(k in t for k in ['tab', 'schedule', 'matrix', 'grid']):
            return 'tabular'
        if any(k in t for k in ['fill', 'blank', 'match']):
            return 'fill_blank'
        if any(k in t for k in ['struct', 'essay', 'short', 'long', 'case', 'written']):
            return 'structured'
        return ''

    def parse_inline_metadata(text_line, q_dict):
        cleaned = text_line.strip()
        # Extract [TYPE: xxx]
        m_type = re.search(r'\[\s*TYPE\s*:\s*([^\]]+)\]', cleaned, re.IGNORECASE)
        if m_type:
            mapped = normalize_q_type(m_type.group(1))
            if mapped:
                q_dict['question_type'] = mapped
            cleaned = (cleaned[:m_type.start()] + cleaned[m_type.end():]).strip()

        # Extract [MARKS: 20] or [20 Marks] or (20 Marks)
        m_marks = re.search(r'[\[\(]\s*(?:MARKS?\s*:\s*)?(\d+(?:\.\d+)?)\s*(?:Marks?|Pts?|Points?)?\s*[\]\)]', cleaned, re.IGNORECASE)
        if m_marks and ('mark' in m_marks.group(0).lower() or 'pt' in m_marks.group(0).lower() or 'point' in m_marks.group(0).lower()):
            q_dict['points'] = float(m_marks.group(1))
            q_dict['points_explicit'] = True
            cleaned = (cleaned[:m_marks.start()] + cleaned[m_marks.end():]).strip()

        # Extract [IMAGE: xxx]
        m_img = re.search(r'\[\s*(?:IMAGE|DIAGRAM|FIGURE)\s*:\s*([^\]]+)\]', cleaned, re.IGNORECASE)
        if m_img:
            q_dict['image_data'] = m_img.group(1).strip()
            cleaned = (cleaned[:m_img.start()] + cleaned[m_img.end():]).strip()

        # Extract [IMAGE_CAPTION: xxx]
        m_cap = re.search(r'\[\s*(?:IMAGE_CAPTION|CAPTION)\s*:\s*([^\]]+)\]', cleaned, re.IGNORECASE)
        if m_cap:
            q_dict['image_caption'] = m_cap.group(1).strip()
            cleaned = (cleaned[:m_cap.start()] + cleaned[m_cap.end():]).strip()

        # Extract [FORMULA: xxx]
        m_form = re.search(r'\[\s*(?:FORMULA|GIVEN)\s*:\s*([^\]]+)\]', cleaned, re.IGNORECASE)
        if m_form:
            f_val = m_form.group(1).strip()
            q_dict['formula_data'] = (q_dict['formula_data'] + '\n' + f_val).strip() if q_dict['formula_data'] else f_val
            cleaned = (cleaned[:m_form.start()] + cleaned[m_form.end():]).strip()

        # Extract [TABLE_TITLE: xxx]
        m_tbl = re.search(r'\[\s*(?:TABLE_TITLE|TABLE)\s*:\s*([^\]]+)\]', cleaned, re.IGNORECASE)
        if m_tbl:
            t_title = m_tbl.group(1).strip()
            if not q_dict.get('table_data'):
                q_dict['table_data'] = {'title': t_title, 'headers': [], 'rows': []}
            else:
                q_dict['table_data']['title'] = t_title
            cleaned = (cleaned[:m_tbl.start()] + cleaned[m_tbl.end():]).strip()

        # Extract trailing (Calculation & Formula): or (Structured / Essay): from export_txt format
        m_export_type = re.search(r'\((Multiple Choice|Structured[^)]*|Calculation[^)]*|Tabular[^)]*|Fill[^)]*)\)\s*:?\s*$', cleaned, re.IGNORECASE)
        if m_export_type:
            mapped = normalize_q_type(m_export_type.group(1))
            if mapped and not q_dict['question_type']:
                q_dict['question_type'] = mapped
            cleaned = cleaned[:m_export_type.start()].strip()

        cleaned = re.sub(r'^:\s*', '', cleaned).strip()
        return cleaned

    def resolve_image_ref(raw_ref):
        ref = (raw_ref or '').strip()
        if not ref:
            return ''
        if ref.startswith('data:image/') or ref.startswith('http://') or ref.startswith('https://'):
            return ref
        # Lookup in uploaded companion image_map by exact name or basename
        base = ref.split('/')[-1].split('\\')[-1]
        if ref in image_map:
            return image_map[ref]
        if base in image_map:
            return image_map[base]
        for k, v in image_map.items():
            if k.lower() == base.lower() or k.lower().rsplit('.', 1)[0] == base.lower().rsplit('.', 1)[0]:
                return v
        return ref

    def flush_current_question():
        nonlocal curr_q, state
        if not curr_q['question_text'].strip():
            if curr_q['table_data'] or curr_q['sub_parts'] or curr_q['formula_data'] or curr_q['image_data']:
                curr_q['question_text'] = (curr_q['table_data'].get('title') if curr_q['table_data'] and curr_q['table_data'].get('title') else '') or "Refer to the accompanying table, diagram, and sub-parts to answer the question:"
            else:
                curr_q = make_empty_q(current_section)
                state = 'text'
                return

        has_mcq_opts = bool(curr_q['option_a'].strip() and curr_q['option_b'].strip())
        if not curr_q['question_type']:
            if has_mcq_opts or curr_q['correct_answer']:
                curr_q['question_type'] = 'mcq'
            elif curr_q['formula_data'].strip():
                curr_q['question_type'] = 'calculation'
            elif curr_q['table_data'] and curr_q['table_data'].get('headers'):
                curr_q['question_type'] = 'tabular'
            else:
                curr_q['question_type'] = 'structured'

        if curr_q['question_type'] == 'mcq' and not curr_q['correct_answer']:
            curr_q['correct_answer'] = 'A'

        if curr_q['question_type'] == 'calculation':
            curr_q['allow_student_calculation'] = True
        if curr_q['question_type'] == 'tabular':
            curr_q['allow_student_table'] = True

        if curr_q['sub_parts'] and not curr_q['points_explicit']:
            sub_sum = sum(float(sp.get('marks') or sp.get('points') or 0) for sp in curr_q['sub_parts'])
            if sub_sum > 0:
                curr_q['points'] = sub_sum

        if not curr_q['question_number']:
            curr_q['question_number'] = str(len(questions) + 1)

        curr_q['image_data'] = resolve_image_ref(curr_q['image_data'])
        questions.append(curr_q)
        curr_q = make_empty_q(current_section)
        state = 'text'

    for raw_line in lines:
        clean = raw_line.strip()
        if not clean or separator_re.match(clean):
            continue
        if clean.startswith('#'):
            continue
        if clean.upper() in [
            'CLARKE INTERNATIONAL UNIVERSITY (CIU)',
            'OFFICIAL EXAMINATION QUESTION PAPER UPLOAD TEMPLATE (.TXT)',
        ] or clean.upper().startswith('EXAMINATION QUESTION PAPER:') or clean.upper().startswith('TOTAL QUESTIONS:'):
            continue

        # Check Pass Mark / Pass Percentage header (e.g. PASS_MARK: 60% or Pass Mark: 60)
        m_pm = re.match(r'^(?:\[\s*)?(?:PASS_MARK|PASS_PERCENTAGE|PASS_SCORE|PASSING_MARK|Pass Mark|Pass Percentage|Pass Score)\s*:\s*(\d+(?:\.\d+)?)\s*%?(?:\s*\])?$', clean, re.IGNORECASE)
        if m_pm and not questions and not seen_sections:
            try:
                val = float(m_pm.group(1))
                if 0.0 <= val <= 100.0:
                    parsed_pass_mark = val
            except (ValueError, TypeError):
                pass
            continue

        if any(clean.startswith(prefix) for prefix in ['Course:', 'Course Unit:', 'Lecturer:', 'Academic Year:', 'Duration:', 'Pass Mark:', 'Pass Percentage:', 'Pass Score:', 'Special Examination:', 'Authorized Students', 'Scheduled Start:', 'Due Date:']):
            continue

        # Check Paper-level Instructions header
        m_paper_instr = paper_instr_re.match(clean)
        if m_paper_instr and not questions and not seen_sections:
            in_paper_instructions = True
            first_inst = m_paper_instr.group(1).strip()
            if first_inst:
                paper_instructions_lines.append(first_inst)
            continue

        # Check Section header (SECTION A, SECTION B, SECTION C...)
        m_sec = section_re.match(clean)
        if m_sec:
            in_paper_instructions = False
            flush_current_question()
            sec_code = (m_sec.group(1) or m_sec.group(2) or 'A').upper()
            current_section = sec_code
            curr_q['section'] = current_section
            rest_title = (m_sec.group(3) or '').strip()
            full_title = f"SECTION {sec_code}: {rest_title}" if rest_title else f"SECTION {sec_code}"
            marks_match = re.search(r'(\d+)\s*Marks?', full_title, re.IGNORECASE)
            sec_marks = int(marks_match.group(1)) if marks_match else (20 if sec_code == 'A' else 40)
            if sec_code not in seen_sections:
                sec_obj = {
                    'code': sec_code,
                    'title': full_title,
                    'instructions': 'Attempt all questions in this section.' if sec_code in ['A', 'B'] else 'Attempt questions as instructed.',
                    'total_marks': sec_marks,
                    'compulsory': sec_code in ['A', 'B']
                }
                seen_sections[sec_code] = sec_obj
                sections_config.append(sec_obj)
            continue

        # Check Section Instructions line
        m_sec_instr = sec_instr_re.match(clean)
        if m_sec_instr and current_section in seen_sections and not curr_q['question_text']:
            in_paper_instructions = False
            seen_sections[current_section]['instructions'] = m_sec_instr.group(1).strip()
            continue

        # Check explicit Question header: Q1. / Question 1 ...
        m_q_exp = q_header_explicit_re.match(clean)
        if m_q_exp:
            in_paper_instructions = False
            flush_current_question()
            curr_q['section'] = current_section
            curr_q['question_number'] = m_q_exp.group(1).strip()
            rem_text = parse_inline_metadata(m_q_exp.group(2), curr_q)
            curr_q['question_text'] = rem_text
            state = 'text'
            continue

        # If we are still in paper instructions (e.g. 1. Attempt ALL questions...), collect instruction lines
        if in_paper_instructions:
            paper_instructions_lines.append(clean)
            continue

        # Check END_QUESTION marker
        if clean.upper() == 'END_QUESTION':
            flush_current_question()
            continue

        # Check ANSWER: X
        ans_match = answer_re.match(clean)
        if ans_match:
            curr_q['correct_answer'] = ans_match.group(1).upper()
            curr_q['question_type'] = 'mcq'
            flush_current_question()
            continue

        # Check MCQ Option A. / B. / C. / D.
        opt_match = option_re.match(clean)
        if opt_match:
            letter = opt_match.group(1).upper()
            opt_text = opt_match.group(2).strip()
            if letter == 'A':
                curr_q['option_a'] = opt_text
            elif letter == 'B':
                curr_q['option_b'] = opt_text
            elif letter == 'C':
                curr_q['option_c'] = opt_text
            elif letter == 'D':
                curr_q['option_d'] = opt_text
            state = 'option'
            continue

        # Check TYPE: xxx
        m_type_line = type_line_re.match(clean)
        if m_type_line:
            mapped = normalize_q_type(m_type_line.group(1))
            if mapped:
                curr_q['question_type'] = mapped
            continue

        # Check MARKS: xx
        m_marks_line = marks_line_re.match(clean)
        if m_marks_line:
            curr_q['points'] = float(m_marks_line.group(1))
            curr_q['points_explicit'] = True
            continue

        # Check FORMULA: ...
        m_formula = formula_line_re.match(clean)
        if m_formula:
            f_val = m_formula.group(1).strip()
            curr_q['formula_data'] = (curr_q['formula_data'] + '\n' + f_val).strip() if curr_q['formula_data'] else f_val
            curr_q['allow_student_calculation'] = True
            continue

        # Check IMAGE: ...
        m_img = image_line_re.match(clean)
        if m_img:
            curr_q['image_data'] = m_img.group(1).strip()
            continue

        # Check IMAGE_CAPTION: ...
        m_cap = caption_line_re.match(clean)
        if m_cap:
            curr_q['image_caption'] = m_cap.group(1).strip()
            continue

        # Check TABLE_TITLE: ... or [Table Title]
        m_tbl_title = table_title_re.match(clean)
        if m_tbl_title:
            t_title = m_tbl_title.group(1).strip()
            if not curr_q['table_data']:
                curr_q['table_data'] = {'title': t_title, 'headers': [], 'rows': []}
            else:
                curr_q['table_data']['title'] = t_title
            continue

        # Check Pipe Table Row: | Col 1 | Col 2 |
        if clean.startswith('|') and clean.endswith('|') and len(clean) > 2:
            cells = [c.strip() for c in clean.strip('|').split('|')]
            # Ignore markdown separator lines like | --- | --- |
            if all(re.match(r'^[-:\s]+$', c) for c in cells if c != ''):
                continue
            if not curr_q['table_data']:
                curr_q['table_data'] = {'title': 'Data Table', 'headers': cells, 'rows': []}
            elif not curr_q['table_data'].get('headers'):
                curr_q['table_data']['headers'] = cells
            else:
                curr_q['table_data']['rows'].append(cells)
            continue

        # Check Sub-parts: (a) ... [5 marks]
        m_sub = subpart_re.match(clean)
        if m_sub:
            sp_label = f"({m_sub.group(1)})"
            sp_rest = m_sub.group(2).strip()
            sp_marks = 2.0
            m_sp_m = re.search(r'[\[\(]\s*(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?)\s*[\]\)]\s*$', sp_rest, re.IGNORECASE)
            if m_sp_m:
                sp_marks = float(m_sp_m.group(1))
                sp_rest = sp_rest[:m_sp_m.start()].strip()
            curr_q['sub_parts'].append({
                'label': sp_label,
                'text': sp_rest,
                'marks': sp_marks,
                'points': sp_marks
            })
            continue

        # Check MARKING GUIDE / GUIDELINES
        m_guide = guidelines_re.match(clean)
        if m_guide:
            curr_q['guidelines'] = m_guide.group(1).strip()
            continue

        # Check ALLOW_STUDENT_CALCULATION / ALLOW_STUDENT_TABLE
        m_allow_c = allow_calc_re.match(clean)
        if m_allow_c:
            curr_q['allow_student_calculation'] = m_allow_c.group(1).upper() in ['YES', 'TRUE', '1']
            continue

        m_allow_t = allow_table_re.match(clean)
        if m_allow_t:
            curr_q['allow_student_table'] = m_allow_t.group(1).upper() in ['YES', 'TRUE', '1']
            continue

        m_allow_g = allow_graph_re.match(clean)
        if m_allow_g:
            curr_q['allow_student_graph'] = m_allow_g.group(1).upper() in ['YES', 'TRUE', '1']
            continue

        # Check numbered question start (e.g. "1. Question text")
        m_num = q_header_numbered_re.match(clean)
        if m_num:
            has_existing_body = bool(
                curr_q['option_a'] or curr_q['sub_parts'] or curr_q['formula_data'] or
                curr_q['table_data'] or curr_q['guidelines']
            )
            if has_existing_body and curr_q['question_text']:
                flush_current_question()
            if not curr_q['question_text']:
                curr_q['section'] = current_section
                curr_q['question_number'] = m_num.group(1).strip()
                curr_q['question_text'] = parse_inline_metadata(m_num.group(2), curr_q)
                state = 'text'
                continue

        # Default: append to current question text
        if state == 'text':
            cleaned_line = parse_inline_metadata(clean, curr_q) if not curr_q['question_text'] else clean
            if curr_q['question_text']:
                curr_q['question_text'] += '\n' + cleaned_line
            else:
                curr_q['question_text'] = cleaned_line

    # Flush trailing question if any
    flush_current_question()

    return {
        'instructions': '\n'.join(paper_instructions_lines).strip(),
        'sections_config': sections_config,
        'questions': questions,
        'pass_mark': parsed_pass_mark if parsed_pass_mark is not None else 50.0,
        'pass_percentage': parsed_pass_mark if parsed_pass_mark is not None else 50.0
    }


def parse_aiken_questions(raw_text):
    """
    Backward-compatible wrapper around parse_rich_exam_txt that returns the parsed question list.
    """
    return parse_rich_exam_txt(raw_text)['questions']


# 7. Exam ViewSet
class ExamViewSet(viewsets.ModelViewSet):
    serializer_class = ExamSerializer

    def update(self, request, *args, **kwargs):
        user = request.user
        if user.role in ['faculty_admin', 'faculty_secretary']:
            return Response({'detail': 'Permission Denied: Faculty Secretaries cannot set or edit examinations.'}, status=status.HTTP_403_FORBIDDEN)
        is_admin = user and (user.role == 'admin' or user.is_superuser)
        time_fields = ['scheduled_start', 'due_date', 'duration_minutes', 'duration']
        for tf in time_fields:
            if tf in request.data:
                if not is_admin:
                    return Response({
                        'detail': 'Permission Denied: Exam scheduled start time, due date, and duration can only be modified by System Administrators.'
                    }, status=status.HTTP_400_BAD_REQUEST)
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        kwargs['partial'] = True
        return self.update(request, *args, **kwargs)

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return Exam.objects.none()

        acad_param = self.request.query_params.get('academic_year') or self.request.query_params.get('acad')
        sem_param = self.request.query_params.get('semester') or self.request.query_params.get('sem')
        status_param = self.request.query_params.get('status')
        without_timetabling_param = self.request.query_params.get('without_timetabling') or self.request.query_params.get('untimetabled')
        without_approval_param = self.request.query_params.get('without_approval') or self.request.query_params.get('unapproved')

        is_admin_or_coord = user.role in ['admin', 'platform_coordinator']
        is_dean = user.role == 'dean'

        # Enforce: ONLY admins and platform coordinators can query or filter exams without timetabling
        if without_timetabling_param in ['true', '1', 'True'] and not is_admin_or_coord:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Permission Denied: Only System Administrators and Platform Coordinators can view exams without timetabling.")

        # ONLY admins, platform coordinators, and faculty deans can query exams without/pending approval
        if without_approval_param in ['true', '1', 'True'] and not (is_admin_or_coord or is_dean):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Permission Denied: Only System Administrators, Platform Coordinators, and Faculty Deans can view exams without approval.")

        if is_admin_or_coord:
            qs = Exam.objects.all().order_by('-created_at')
            if without_timetabling_param in ['true', '1', 'True']:
                qs = qs.filter(timetables__isnull=True)
            if without_approval_param in ['true', '1', 'True']:
                qs = qs.filter(is_approved_by_dean=False)
        elif user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            if not assigned_facs.exists():
                return Exam.objects.none()
            qs = Exam.objects.filter(
                models.Q(course__faculty__in=assigned_facs) |
                models.Q(course_unit__course__faculty__in=assigned_facs) |
                models.Q(additional_courses__faculty__in=assigned_facs) |
                models.Q(additional_course_units__course__faculty__in=assigned_facs)
            ).distinct().order_by('-created_at')
            if is_dean and without_approval_param in ['true', '1', 'True']:
                qs = qs.filter(is_published=True, is_approved_by_dean=False)
        elif user.role == 'student':
            student_courses = get_user_scoped_courses(user)
            student_year = getattr(user, 'year_of_study', 1) or 1
            student_sem = getattr(user, 'semester', 1) or 1
            student_acad = getattr(user, 'academic_year', '2026/2027') or '2026/2027'

            qs = Exam.objects.filter(
                models.Q(is_active=True) | models.Q(is_published=True)
            ).filter(
                models.Q(is_approved_by_dean=True) | models.Q(review_status='approved')
            )

            course_match = (
                models.Q(course__in=student_courses) |
                models.Q(course_unit__course__in=student_courses) |
                models.Q(additional_courses__in=student_courses) |
                models.Q(additional_course_units__course__in=student_courses)
            )

            year_match = (
                models.Q(year_of_study=student_year) | models.Q(year_of_study=0) |
                models.Q(course_unit__year_of_study=student_year) |
                models.Q(additional_course_units__year_of_study=student_year)
            )
            sem_match = (
                models.Q(semester=student_sem) | models.Q(semester=0) |
                models.Q(course_unit__semester=student_sem) |
                models.Q(additional_course_units__semester=student_sem)
            )
            acad_match = (
                models.Q(academic_year__iexact=student_acad) |
                models.Q(academic_year__isnull=True) |
                models.Q(academic_year__iexact='All') |
                models.Q(academic_year='')
            )

            qs = qs.filter(
                (course_match & year_match & sem_match & acad_match & models.Q(is_special=False)) |
                models.Q(special_students=user)
            ).distinct().order_by('-created_at')
        elif user.role == 'lecturer':
            assigned_facs = get_user_assigned_faculties(user)
            if not assigned_facs.exists():
                return Exam.objects.none()

            faculty_match = (
                models.Q(course__faculty__in=assigned_facs) |
                models.Q(course_unit__course__faculty__in=assigned_facs) |
                models.Q(additional_courses__faculty__in=assigned_facs) |
                models.Q(additional_course_units__course__faculty__in=assigned_facs)
            )

            # Strict scoping: Lecturers can only see exams they set themselves,
            # or exams directly linked to their own timetabled/invigilated slots.
            qs = Exam.objects.filter(faculty_match).filter(
                models.Q(lecturer=user) |
                models.Q(timetables__lecturer=user) |
                models.Q(timetables__invigilator=user)
            ).distinct().order_by('-created_at')
        elif user.role in ['vc', 'dvc', 'registrar', 'academic_registrar', 'rector', 'admin', 'platform_coordinator']:
            qs = Exam.objects.all().order_by('-created_at')
        elif user.is_superuser:
            qs = Exam.objects.all().order_by('-created_at')
        else:
            return Exam.objects.none()

        acad_param = self.request.query_params.get('academic_years') or self.request.query_params.get('academic_year') or self.request.query_params.get('acad')
        if acad_param and str(acad_param).strip() and str(acad_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            ay_clean = str(acad_param).strip()
            if ',' in ay_clean:
                ay_list = [x.strip() for x in ay_clean.split(',') if x.strip()]
                qs = qs.filter(models.Q(academic_year__in=ay_list) | models.Q(academic_year='All') | models.Q(academic_year__isnull=True))
            else:
                qs = qs.filter(models.Q(academic_year__iexact=ay_clean) | models.Q(academic_year='All') | models.Q(academic_year__isnull=True))
        if sem_param and sem_param not in ['All', 'ALL']:
            try:
                s_int = int(sem_param)
                qs = qs.filter(models.Q(semester=s_int) | models.Q(semester=0))
            except (ValueError, TypeError):
                pass

        if status_param and str(status_param).strip() and str(status_param).strip() != 'All':
            s_clean = str(status_param).strip().lower()
            now = timezone.now()
            if s_clean in ['in progress', 'inprogress', 'active']:
                qs = qs.filter(
                    models.Q(scheduled_start__lte=now) | models.Q(scheduled_start__isnull=True),
                    models.Q(due_date__gte=now) | models.Q(due_date__isnull=True)
                )
            elif s_clean in ['ended', 'completed', 'past']:
                qs = qs.filter(due_date__lt=now)
            elif s_clean in ['scheduled', 'upcoming']:
                qs = qs.filter(scheduled_start__gt=now)
            elif s_clean in ['pending_approval', 'pending approval', 'pending_dean', 'pending dean', 'pending']:
                qs = qs.filter(is_published=True, is_approved_by_dean=False)

        course_param = self.request.query_params.get('courses') or self.request.query_params.get('course') or self.request.query_params.get('course_id')
        if course_param and str(course_param).strip() and str(course_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            c_items = [x.strip() for x in str(course_param).split(',') if x.strip()]
            c_q = models.Q()
            for item in c_items:
                if item.isdigit():
                    c_id = int(item)
                    c_q |= (
                        models.Q(course_id=c_id) |
                        models.Q(course_unit__course_id=c_id) |
                        models.Q(additional_courses__id=c_id) |
                        models.Q(additional_course_units__course_id=c_id)
                    )
                else:
                    c_q |= (
                        models.Q(course__code__iexact=item) |
                        models.Q(course_unit__course__code__iexact=item) |
                        models.Q(additional_courses__code__iexact=item) |
                        models.Q(additional_course_units__course__code__iexact=item)
                    )
            qs = qs.filter(c_q)

        faculty_param = self.request.query_params.get('faculties') or self.request.query_params.get('faculty')
        if faculty_param and str(faculty_param).strip() and str(faculty_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            f_items = [x.strip() for x in str(faculty_param).split(',') if x.strip()]
            f_q = models.Q()
            for item in f_items:
                if item.isdigit():
                    f_id = int(item)
                    f_q |= (
                        models.Q(course__faculty_id=f_id) |
                        models.Q(course_unit__course__faculty_id=f_id) |
                        models.Q(additional_courses__faculty_id=f_id) |
                        models.Q(additional_course_units__course__faculty_id=f_id)
                    )
                else:
                    f_q |= (
                        models.Q(course__faculty__code__iexact=item) |
                        models.Q(course_unit__course__faculty__code__iexact=item) |
                        models.Q(additional_courses__faculty__code__iexact=item) |
                        models.Q(additional_course_units__course__faculty__code__iexact=item)
                    )
            qs = qs.filter(f_q)

        course_unit_param = self.request.query_params.get('course_unit') or self.request.query_params.get('unit')
        if course_unit_param and str(course_unit_param).strip() and str(course_unit_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            cu_clean = str(course_unit_param).strip()
            if cu_clean.isdigit():
                c_uid = int(cu_clean)
                qs = qs.filter(models.Q(course_unit_id=c_uid) | models.Q(additional_course_units__id=c_uid))
            else:
                qs = qs.filter(models.Q(course_unit__code__iexact=cu_clean) | models.Q(course_unit__name__icontains=cu_clean) | models.Q(additional_course_units__code__iexact=cu_clean))

        lecturer_param = self.request.query_params.get('lecturer') or self.request.query_params.get('lecturer_id')
        if lecturer_param and str(lecturer_param).strip() and str(lecturer_param).strip() != 'All':
            if str(lecturer_param).strip().isdigit():
                qs = qs.filter(lecturer_id=int(lecturer_param.strip()))
            else:
                qs = qs.filter(
                    models.Q(lecturer__username__iexact=str(lecturer_param).strip()) |
                    models.Q(lecturer__first_name__icontains=str(lecturer_param).strip()) |
                    models.Q(lecturer__last_name__icontains=str(lecturer_param).strip())
                )

        search_param = self.request.query_params.get('search')
        if search_param and str(search_param).strip():
            s_val = str(search_param).strip()
            qs = qs.filter(
                models.Q(title__icontains=s_val) |
                models.Q(course__code__icontains=s_val) |
                models.Q(course__name__icontains=s_val) |
                models.Q(lecturer__username__icontains=s_val) |
                models.Q(lecturer__first_name__icontains=s_val) |
                models.Q(lecturer__last_name__icontains=s_val)
            )

        return qs.select_related(
            'course', 'course__faculty',
            'course_unit', 'course_unit__course', 'course_unit__course__faculty',
            'lecturer'
        ).prefetch_related(
            'additional_courses', 'additional_course_units__course', 'special_students'
        ).annotate(
            _annotated_questions_count=models.Count('questions', distinct=True)
        )

    def _resolve_exam_timetable(self, user, course=None, course_unit=None, timetable_id=None):
        if timetable_id and str(timetable_id).isdigit():
            tt = ExamTimetable.objects.select_related('course', 'course_unit', 'lecturer', 'faculty', 'exam').filter(id=int(timetable_id)).first()
            if tt:
                return tt
        qs = ExamTimetable.objects.select_related('course', 'course_unit', 'lecturer', 'faculty', 'exam')
        if course_unit:
            qs_unit = qs.filter(course_unit=course_unit)
            if user and user.role == 'lecturer':
                qs_lec = qs_unit.filter(
                    models.Q(lecturer=user) |
                    models.Q(invigilator=user) |
                    (models.Q(lecturer__isnull=True) & models.Q(course_unit__lecturers=user))
                )
                tt_free = qs_lec.filter(exam__isnull=True).order_by('-exam_date').first()
                if tt_free:
                    return tt_free
                tt_lec = qs_lec.order_by('-exam_date').first()
                if tt_lec:
                    return tt_lec
            tt_any_free = qs_unit.filter(exam__isnull=True).order_by('-exam_date').first()
            if tt_any_free:
                return tt_any_free
            tt_any = qs_unit.order_by('-exam_date').first()
            if tt_any:
                return tt_any
            return None
        if course:
            qs_course = qs.filter(course=course)
            if user and user.role == 'lecturer':
                qs_lec = qs_course.filter(
                    models.Q(lecturer=user) |
                    models.Q(invigilator=user) |
                    (models.Q(lecturer__isnull=True) & models.Q(course_unit__lecturers=user))
                )
                tt_free = qs_lec.filter(exam__isnull=True).order_by('-exam_date').first()
                if tt_free:
                    return tt_free
                tt_lec = qs_lec.order_by('-exam_date').first()
                if tt_lec:
                    return tt_lec
            tt_any_free = qs_course.filter(exam__isnull=True).order_by('-exam_date').first()
            if tt_any_free:
                return tt_any_free
            return qs_course.order_by('-exam_date').first()
        return None

    def _is_user_timetabled_for_slot(self, user, timetable_obj):
        if not user or not timetable_obj:
            return False
        if user.role in ['admin', 'platform_coordinator']:
            return True
        assigned_facs = get_user_assigned_faculties(user)
        if assigned_facs.exists():
            slot_fac_id = timetable_obj.faculty_id or (timetable_obj.course.faculty_id if timetable_obj.course else None)
            if slot_fac_id and not assigned_facs.filter(id=slot_fac_id).exists():
                return False
        if timetable_obj.lecturer_id == user.id or timetable_obj.invigilator_id == user.id:
            return True
        if timetable_obj.course_unit and timetable_obj.course_unit.lecturers.filter(id=user.id).exists():
            return True
        if hasattr(user, 'assigned_course_units') and timetable_obj.course_unit_id and user.assigned_course_units.filter(id=timetable_obj.course_unit_id).exists():
            return True
        if timetable_obj.course_id and user.assigned_courses.filter(id=timetable_obj.course_id).exists():
            return True
        return False

    def perform_create(self, serializer):
        from datetime import datetime
        from rest_framework.exceptions import PermissionDenied
        user = self.request.user
        if user.role not in ['admin', 'platform_coordinator', 'lecturer']:
            raise PermissionDenied("Permission Denied: Only timetabled Lecturers, System Administrators, and Platform Coordinators can set examinations.")

        req_data = self.request.data
        tt_id = req_data.get('timetable') or req_data.get('timetable_id')
        course = serializer.validated_data.get('course')
        course_unit = serializer.validated_data.get('course_unit')

        timetable_obj = self._resolve_exam_timetable(user, course=course, course_unit=course_unit, timetable_id=tt_id)

        # Enforce: Exams can ONLY be set without timetabling by Admins and Platform Coordinators
        if user.role == 'lecturer':
            if not timetable_obj or not self._is_user_timetabled_for_slot(user, timetable_obj):
                raise PermissionDenied("Permission Denied: Exams can only be set without timetabling by administrators and platform coordinators. For lecturers, ensure your course unit has been scheduled on the Faculty Exam Timetable and you are the assigned lecturer.")
            assigned_facs = get_user_assigned_faculties(user)
            scoped_courses = get_user_scoped_courses(user)
            if course and not scoped_courses.filter(id=course.id).exists():
                raise PermissionDenied("Permission Denied: You can only select from your assigned courses.")
            if course and assigned_facs.exists() and course.faculty_id and not assigned_facs.filter(id=course.faculty_id).exists():
                raise PermissionDenied("Permission Denied: You can only select courses from your assigned faculty.")

        # Enforce: Only ONE exam can be set per timetabled slot (prevents duplicate exams)
        if timetable_obj:
            existing_slot_exam = timetable_obj.exam if timetable_obj.exam_id else Exam.objects.filter(timetables=timetable_obj).first()
            if existing_slot_exam:
                raise serializers.ValidationError({
                    "timetable": f"Duplicate Exam Prevented: An examination ('{existing_slot_exam.title}') has already been set for this timetabled slot ({timetable_obj.exam_date} {str(timetable_obj.start_time)[:5]}-{str(timetable_obj.end_time)[:5]}). Only one exam can be set per timetabled slot. Please edit the existing exam paper instead."
                })

        # Automatically pick exam details from the Exam Timetable slot when available
        if timetable_obj:
            if timetable_obj.course:
                course = timetable_obj.course
                serializer.validated_data['course'] = course
            if timetable_obj.course_unit:
                course_unit = timetable_obj.course_unit
                serializer.validated_data['course_unit'] = course_unit
            if timetable_obj.academic_year:
                serializer.validated_data['academic_year'] = timetable_obj.academic_year
            if timetable_obj.semester:
                serializer.validated_data['semester'] = timetable_obj.semester
            elif course_unit and course_unit.semester:
                serializer.validated_data['semester'] = course_unit.semester
            if timetable_obj.year_of_study:
                serializer.validated_data['year_of_study'] = timetable_obj.year_of_study
            elif course_unit and course_unit.year_of_study:
                serializer.validated_data['year_of_study'] = course_unit.year_of_study

            if timetable_obj.exam_date and timetable_obj.start_time and timetable_obj.end_time:
                tz = timezone.get_current_timezone()
                dt_start = timezone.make_aware(datetime.combine(timetable_obj.exam_date, timetable_obj.start_time), tz)
                dt_end = timezone.make_aware(datetime.combine(timetable_obj.exam_date, timetable_obj.end_time), tz)
                serializer.validated_data['scheduled_start'] = dt_start
                serializer.validated_data['due_date'] = dt_end
                calc_duration = int((dt_end - dt_start).total_seconds() // 60)
                if calc_duration > 0:
                    serializer.validated_data['duration_minutes'] = calc_duration

        if not course and course_unit and course_unit.course:
            course = course_unit.course
            serializer.validated_data['course'] = course
        if not course:
            raise serializers.ValidationError({"course": "A valid course or exam timetable slot is required to create an examination."})

        year_of_study = serializer.validated_data.get('year_of_study', 0)
        semester = serializer.validated_data.get('semester', 0)
        scheduled_start = serializer.validated_data.get('scheduled_start')
        due_date = serializer.validated_data.get('due_date')
        now = timezone.now()
        min_allowed = now - timezone.timedelta(minutes=5)

        if not timetable_obj:
            if scheduled_start and scheduled_start < min_allowed:
                raise serializers.ValidationError({"scheduled_start": "Exam start date and time cannot be in the past. Please select the current or a future Ugandan time (EAT)."})
            if due_date and due_date < min_allowed:
                raise serializers.ValidationError({"due_date": "Exam stop date and time cannot be in the past. Please select the current or a future Ugandan time (EAT)."})
        if scheduled_start and due_date and due_date <= scheduled_start:
            raise serializers.ValidationError({"due_date": "Exam stop time must be strictly after the start time."})

        if user.role not in ['admin', 'platform_coordinator'] and year_of_study == 0 and not course_unit:
            raise serializers.ValidationError({"detail": "Permission Denied: Only System Administrators and Platform Coordinators can set exams for All Course Units & All Years (Year 0). Please select an assigned course unit and specific year of study."})

        if course_unit:
            if year_of_study == 0 or 'year_of_study' not in serializer.validated_data:
                serializer.validated_data['year_of_study'] = course_unit.year_of_study
            if semester == 0 or 'semester' not in serializer.validated_data:
                serializer.validated_data['semester'] = course_unit.semester
            title = serializer.validated_data.get('title', '').strip()
            if not title and timetable_obj:
                title = timetable_obj.title
            if course_unit.name and not title.lower().endswith(course_unit.name.lower()) and course_unit.name.lower() not in title.lower():
                serializer.validated_data['title'] = f"{title} - {course_unit.name}" if title else course_unit.name

        # Save as DRAFT upon confirmed creation until explicitly published by author
        target_lecturer = user
        if user.role in ['admin', 'platform_coordinator'] and timetable_obj and timetable_obj.lecturer:
            req_lec_id = req_data.get('lecturer')
            if req_lec_id and str(req_lec_id).isdigit():
                lec_u = User.objects.filter(id=int(req_lec_id)).first()
                if lec_u:
                    target_lecturer = lec_u

        target_approved = False
        target_approved_by = None
        target_approved_at = None
        target_published = False
        target_active = False

        if user.role in ['admin', 'platform_coordinator']:
            # Only Admins and Platform Coordinators can set exams without approval
            if req_data.get('is_approved_by_dean') is not None or req_data.get('is_approved') is not None or req_data.get('without_approval'):
                target_approved = bool(req_data.get('is_approved_by_dean') or req_data.get('is_approved') or req_data.get('without_approval'))
            elif req_data.get('is_published') is not None or req_data.get('is_active') is not None:
                target_approved = bool(req_data.get('is_published') or req_data.get('is_active'))
            
            if req_data.get('is_published') is not None or req_data.get('is_active') is not None:
                target_published = bool(req_data.get('is_published') or req_data.get('is_active'))
                target_active = target_published
            elif target_approved:
                target_published = True
                target_active = True

            if target_approved:
                target_approved_by = user
                target_approved_at = timezone.now()

        exam = serializer.save(
            lecturer=target_lecturer,
            is_published=target_published,
            is_active=target_active,
            is_approved_by_dean=target_approved,
            approved_by=target_approved_by,
            approved_at=target_approved_at
        )
        if timetable_obj and timetable_obj.exam_id != exam.id:
            timetable_obj.exam = exam
            timetable_obj.save(update_fields=['exam'])
        if timetable_obj and hasattr(timetable_obj, 'additional_courses') and timetable_obj.additional_courses.exists():
            for ac in timetable_obj.additional_courses.all():
                if ac != exam.course:
                    exam.additional_courses.add(ac)
        if timetable_obj and hasattr(timetable_obj, 'additional_courses') and timetable_obj.additional_courses.exists():
            for ac in timetable_obj.additional_courses.all():
                if ac != exam.course:
                    exam.additional_courses.add(ac)
        log_system_event(user, f"Exam Created (Draft): {exam.title} ({exam.course.code})", level="INFO")

    def perform_update(self, serializer):
        user = self.request.user
        instance = serializer.instance
        scoring_fields = {'max_score', 'exam_weight_percentage', 'coursework_weight_percentage', 'pass_mark', 'pass_percentage'}
        incoming_keys = set(k for k in (self.request.data.keys() if hasattr(self.request.data, 'keys') else []))
        is_scoring_only = bool(incoming_keys) and incoming_keys.issubset(scoring_fields)

        if user.role in ['registrar', 'dvc', 'vc']:
            raise serializers.ValidationError({"detail": "Permission Denied: Academic Registrars, DVC, and VC are restricted from editing exams."})
        if user.role in ['faculty_admin', 'dean'] and not is_scoring_only:
            raise serializers.ValidationError({"detail": "Permission Denied: Faculty Admins and Deans can only update exam scoring settings (max score, weights, pass mark) directly."})
        if user.role == 'lecturer':
            assigned_cids = user.assigned_courses.values_list('id', flat=True)
            is_owner_or_assigned = (
                instance.lecturer == user or
                instance.course_id in assigned_cids or
                (instance.course_unit and instance.course_unit.lecturers.filter(id=user.id).exists())
            )
            if not is_owner_or_assigned:
                raise serializers.ValidationError({"detail": "Permission Denied: You can only update your own created or assigned exams."})
            if instance.is_approved_by_dean and not is_scoring_only:
                raise serializers.ValidationError({"detail": "Permission Denied: Approved exams cannot have questions or schedules modified by the lecturer. You can still update scoring settings (Max Score, Weights, Pass Mark)."})

        # Only enforce future-date checks if the date/time is actually being CHANGED!
        # This allows editing details or scoring settings on past/ended exams without altering date or time.
        scheduled_start = serializer.validated_data.get('scheduled_start')
        due_date = serializer.validated_data.get('due_date')
        now = timezone.now()
        min_allowed = now - timezone.timedelta(minutes=5)

        start_changed = (
            'scheduled_start' in serializer.validated_data and
            scheduled_start is not None and
            (instance.scheduled_start is None or abs((scheduled_start - instance.scheduled_start).total_seconds()) > 60)
        )
        due_changed = (
            'due_date' in serializer.validated_data and
            due_date is not None and
            (instance.due_date is None or abs((due_date - instance.due_date).total_seconds()) > 60)
        )

        if start_changed and scheduled_start < min_allowed:
            raise serializers.ValidationError({"scheduled_start": "Exam start date and time cannot be set to a past time."})
        if due_changed and due_date < min_allowed:
            raise serializers.ValidationError({"due_date": "Exam stop date and time cannot be set to a past time."})
        if (start_changed or due_changed):
            eff_start = scheduled_start if 'scheduled_start' in serializer.validated_data else instance.scheduled_start
            eff_due = due_date if 'due_date' in serializer.validated_data else instance.due_date
            if eff_start and eff_due and eff_due <= eff_start:
                raise serializers.ValidationError({"due_date": "Exam stop time must be strictly after the start time."})

        old_max = instance.max_score
        old_weight = instance.exam_weight_percentage
        old_pass = instance.pass_mark

        exam = serializer.save()

        if exam.max_score != old_max or exam.exam_weight_percentage != old_weight or exam.pass_mark != old_pass:
            _recalculate_exam_attempts_for_scoring(exam)

        log_system_event(user, f"Exam Updated: {exam.title} ({exam.course.code})", level="INFO")

    def perform_destroy(self, instance):
        user = self.request.user
        if user.role in ['faculty_admin', 'dean', 'registrar', 'dvc', 'vc']:
            raise serializers.ValidationError({"detail": "Permission Denied: Faculty Secretaries, Deans, Academic Registrars, DVC, and VC are restricted from deleting exams."})
        if user.role == 'lecturer':
            if instance.lecturer != user:
                raise serializers.ValidationError({"detail": "Permission Denied: You can only delete your own created exams."})
            if instance.is_approved_by_dean:
                raise serializers.ValidationError({"detail": "Permission Denied: Approved exams cannot be deleted by the lecturer."})
        instance.delete()

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def live_students(self, request, pk=None):
        exam = self.get_object()
        user = request.user

        is_staff = user.role in ['admin', 'platform_coordinator', 'dean', 'faculty_admin', 'faculty_secretary', 'registrar', 'dvc', 'vc']
        is_lecturer = user.role == 'lecturer'
        
        if not (is_staff or is_lecturer):
            return Response({'detail': 'Permission Denied: Only authorized staff and lecturers can monitor student exam status.'}, status=status.HTTP_403_FORBIDDEN)
        
        if is_lecturer and not is_staff:
            is_exam_owner = (
                exam.lecturer_id == user.id or
                (exam.course_unit and exam.course_unit.lecturers.filter(id=user.id).exists()) or
                user.assigned_course_units.filter(id=exam.course_unit_id).exists() or
                exam.timetables.filter(models.Q(lecturer=user) | models.Q(invigilator=user)).exists() or
                (exam.course and user.assigned_courses.filter(id=exam.course_id).exists())
            )
            if not is_exam_owner:
                return Response({'detail': 'Permission Denied: You can only monitor student status and submissions for your own set or assigned exams.'}, status=status.HTTP_403_FORBIDDEN)

        courses = [exam.course] + list(exam.additional_courses.all())
        course_ids = [c.id for c in courses if c]

        students_qs = User.objects.filter(role='student', is_active=True).filter(
            models.Q(assigned_courses__in=course_ids) |
            models.Q(exam_attempts__exam=exam)
        ).distinct()

        if exam.year_of_study and exam.year_of_study != 0:
            students_qs = students_qs.filter(models.Q(year_of_study=exam.year_of_study) | models.Q(exam_attempts__exam=exam)).distinct()

        auto_finalize_expired_attempts(exam=exam)
        attempts = {att.student_id: att for att in ExamAttempt.objects.filter(exam=exam).select_related('student')}

        now = timezone.now()
        if exam.scheduled_start and now < exam.scheduled_start:
            exam_status = 'Scheduled'
        elif exam.due_date and now > exam.due_date:
            exam_status = 'Ended'
        else:
            exam_status = 'In Progress'

        status_filter = (request.query_params.get('status') or '').strip().capitalize()
        search_filter = (request.query_params.get('search') or '').strip().lower()
        unit_filter = (request.query_params.get('course_unit') or request.query_params.get('unit') or '').strip()
        faculty_filter = (request.query_params.get('faculty') or '').strip()

        students_list = []
        counts = {'total': 0, 'started': 0, 'submitted': 0, 'pending': 0}
        by_faculty = {}
        by_course_unit = {}

        for student in students_qs:
            att = attempts.get(student.id)
            if att and att.completed_at:
                s_status = 'Submitted'
                started_at = att.started_at
                completed_at = att.completed_at
                score = att.score
                tab_switches = att.tab_switches_count
                auto_reason = att.auto_submitted_reason
                is_late = att.is_late
            elif att and not att.completed_at:
                s_status = 'Started'
                started_at = att.started_at
                completed_at = None
                score = None
                tab_switches = att.tab_switches_count
                auto_reason = None
                is_late = att.is_late
            else:
                s_status = 'Pending'
                started_at = None
                completed_at = None
                score = None
                tab_switches = 0
                auto_reason = None
                is_late = False

            counts['total'] += 1
            if s_status == 'Started':
                counts['started'] += 1
            elif s_status == 'Submitted':
                counts['submitted'] += 1
            else:
                counts['pending'] += 1

            fac = resolve_user_faculty(student)
            fac_name = fac.name if fac else (student.faculty.name if student.faculty else 'General Faculty')
            fac_code = fac.code if fac else (student.faculty.code if student.faculty else 'GEN')
            by_faculty[fac_name] = by_faculty.get(fac_name, 0) + 1

            unit_name = exam.course_unit.name if exam.course_unit else (exam.course.name if exam.course else 'Core Unit')
            by_course_unit[unit_name] = by_course_unit.get(unit_name, 0) + 1

            if status_filter and status_filter != 'All' and s_status.lower() != status_filter.lower():
                continue
            if unit_filter and unit_filter != 'All':
                if unit_filter.isdigit() and exam.course_unit_id != int(unit_filter):
                    continue
                elif not unit_filter.isdigit() and unit_filter.lower() not in unit_name.lower():
                    continue
            if faculty_filter and faculty_filter != 'All':
                if faculty_filter.isdigit() and fac and fac.id != int(faculty_filter):
                    continue
                elif not faculty_filter.isdigit() and faculty_filter.lower() not in fac_name.lower() and faculty_filter.lower() not in fac_code.lower():
                    continue
            if search_filter:
                full_name = (student.get_full_name() or '').lower()
                uname = student.username.lower()
                reg_num = (student.reg_number or student.registration_number or '').lower()
                if search_filter not in full_name and search_filter not in uname and search_filter not in reg_num:
                    continue

            started_at_eat = timezone.localtime(started_at).strftime('%Y-%m-%d %H:%M:%S EAT') if started_at else None
            completed_at_eat = timezone.localtime(completed_at).strftime('%Y-%m-%d %H:%M:%S EAT') if completed_at else None
            students_list.append({
                'id': student.id,
                'username': student.username,
                'name': student.get_full_name() or student.username,
                'reg_number': student.reg_number or student.registration_number or 'N/A',
                'faculty_name': fac_name,
                'faculty_code': fac_code,
                'course_name': exam.course.name if exam.course else '',
                'course_code': exam.course.code if exam.course else '',
                'course_unit_name': unit_name,
                'year_of_study': student.year_of_study,
                'semester': student.semester,
                'status': s_status,
                'started_at': started_at,
                'started_at_eat': started_at_eat,
                'completed_at': completed_at,
                'completed_at_eat': completed_at_eat,
                'submission_type': att.submission_type if (att and att.completed_at) else ('in_progress' if att else None),
                'submission_type_display': att.get_submission_type_display_safe() if att else 'Not Attempted',
                'score': score,
                'tab_switches_count': tab_switches,
                'auto_submitted_reason': auto_reason,
                'is_late': is_late
            })

        return Response({
            'exam_id': exam.id,
            'title': exam.title,
            'course_code': exam.course.code if exam.course else '',
            'scheduled_start': exam.scheduled_start,
            'due_date': exam.due_date,
            'duration_minutes': exam.duration_minutes,
            'exam_status': exam_status,
            'counts': counts,
            'by_faculty': by_faculty,
            'by_course_unit': by_course_unit,
            'students': students_list
        })

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsDean | IsAdmin | IsPlatformCoordinator | IsFacultyAdmin])
    def approve_exam(self, request, pk=None):
        try:
            exam = self.get_object()
        except Exception:
            exam = Exam.objects.filter(pk=pk).first()
            if not exam:
                return Response({'detail': 'Exam not found.'}, status=status.HTTP_404_NOT_FOUND)
        user = request.user
        is_admin_or_coord = user.role in ['admin', 'platform_coordinator'] or user.is_superuser

        # Scope check for Dean / Faculty Admin: must belong to one of the exam's respective faculties unless bypassed by Admin / Platform Coordinator
        if not is_admin_or_coord and user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            assigned_fac_ids = set(assigned_facs.values_list('id', flat=True))
            exam_fac_ids = set()
            if exam.course_id and exam.course and exam.course.faculty_id:
                exam_fac_ids.add(exam.course.faculty_id)
            if exam.course_unit_id and exam.course_unit and exam.course_unit.course and exam.course_unit.course.faculty_id:
                exam_fac_ids.add(exam.course_unit.course.faculty_id)
            for c in exam.additional_courses.all():
                if c.faculty_id:
                    exam_fac_ids.add(c.faculty_id)
            for u in exam.additional_course_units.all():
                if u.course and u.course.faculty_id:
                    exam_fac_ids.add(u.course.faculty_id)

            if exam_fac_ids and not assigned_fac_ids.intersection(exam_fac_ids):
                return Response({'detail': 'Permission Denied: You can only approve examinations belonging to your respective faculty.'}, status=status.HTTP_403_FORBIDDEN)

        target_approval = not exam.is_approved_by_dean
        if 'is_approved_by_dean' in request.data:
            target_approval = bool(request.data.get('is_approved_by_dean'))

        # Require exam to be published by author before Dean approval (Admin and Platform Coordinator can bypass draft state)
        if target_approval and not (exam.is_published or exam.is_active):
            if not is_admin_or_coord:
                return Response({
                    'detail': 'Cannot approve a draft examination. The examination must first be published by its author before Faculty Dean approval.'
                }, status=status.HTTP_400_BAD_REQUEST)
            else:
                exam.is_published = True
                exam.is_active = True

        exam.is_approved_by_dean = target_approval
        if target_approval:
            exam.approved_by = user
            exam.approved_at = timezone.now()
            exam.review_status = 'approved'
            exam.reviewed_by = user
            exam.reviewed_at = timezone.now()
            exam.is_active = True
        else:
            exam.approved_by = None
            exam.approved_at = None
            exam.review_status = 'pending_approval'
        exam.save(update_fields=['is_approved_by_dean', 'approved_by', 'approved_at', 'review_status', 'reviewed_by', 'reviewed_at', 'is_published', 'is_active'])

        if target_approval and exam.lecturer:
            create_notification(
                recipient=exam.lecturer,
                sender=user,
                title=f"✅ Exam Paper Approved: {exam.title}",
                message=f"Dean {user.get_full_name() or user.username} approved examination paper '{exam.title}' ({getattr(exam.course, 'code', '')}).",
                notification_type='exam_review',
                action_url="/dashboard/exams/",
                metadata={'exam_id': exam.id, 'status': 'approved'}
            )

        log_system_event(
            user,
            "EXAM_DEAN_APPROVAL_UPDATED",
            level="AUDIT",
            details=f"Exam '{exam.title}' ({exam.course.code}) approval set to {exam.is_approved_by_dean} by {user.username} ({user.role})."
        )
        return Response({
            'detail': f"Exam approval status updated to: {'APPROVED BY DEAN' if exam.is_approved_by_dean else 'PENDING APPROVAL'}",
            'is_approved_by_dean': exam.is_approved_by_dean,
            'review_status': exam.review_status,
            'approved_by_name': (user.get_full_name() or user.username) if exam.is_approved_by_dean else None,
            'approved_at': exam.approved_at
        })

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsDean | IsAdmin | IsPlatformCoordinator | IsFacultyAdmin])
    def send_back_exam(self, request, pk=None):
        try:
            exam = self.get_object()
        except Exception:
            exam = Exam.objects.filter(pk=pk).first()
            if not exam:
                return Response({'detail': 'Exam not found.'}, status=status.HTTP_404_NOT_FOUND)
        user = request.user
        is_admin_or_coord = user.role in ['admin', 'platform_coordinator'] or user.is_superuser

        # Scope check for Dean / Faculty Admin
        if not is_admin_or_coord and user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            assigned_fac_ids = set(assigned_facs.values_list('id', flat=True))
            exam_fac_ids = set()
            if exam.course_id and exam.course and exam.course.faculty_id:
                exam_fac_ids.add(exam.course.faculty_id)
            if exam.course_unit_id and exam.course_unit and exam.course_unit.course and exam.course_unit.course.faculty_id:
                exam_fac_ids.add(exam.course_unit.course.faculty_id)
            for c in exam.additional_courses.all():
                if c.faculty_id:
                    exam_fac_ids.add(c.faculty_id)
            for u in exam.additional_course_units.all():
                if u.course and u.course.faculty_id:
                    exam_fac_ids.add(u.course.faculty_id)

            if exam_fac_ids and not assigned_fac_ids.intersection(exam_fac_ids):
                return Response({'detail': 'Permission Denied: You can only review examinations belonging to your respective faculty.'}, status=status.HTTP_403_FORBIDDEN)

        comments = (request.data.get('comments') or request.data.get('dean_review_comments') or request.data.get('feedback') or '').strip()
        if not comments:
            return Response({'detail': 'Feedback comments are required when sending back an exam for revision.'}, status=status.HTTP_400_BAD_REQUEST)

        exam.review_status = 'needs_revision'
        exam.dean_review_comments = comments
        exam.reviewed_by = user
        exam.reviewed_at = timezone.now()
        exam.is_approved_by_dean = False
        exam.is_published = False
        exam.is_active = False
        exam.save(update_fields=['review_status', 'dean_review_comments', 'reviewed_by', 'reviewed_at', 'is_approved_by_dean', 'is_published', 'is_active'])

        if exam.lecturer:
            create_notification(
                recipient=exam.lecturer,
                sender=user,
                title=f"⚠️ Exam Paper Sent Back: {exam.title}",
                message=f"Dean {user.get_full_name() or user.username} sent back '{exam.title}' for revision. Comments: {comments}",
                notification_type='exam_review',
                action_url="/dashboard/exams/",
                metadata={'exam_id': exam.id, 'status': 'needs_revision'}
            )

        log_system_event(
            user,
            "EXAM_SENT_BACK_FOR_REVISION",
            level="AUDIT",
            details=f"Dean/Reviewer {user.username} sent back exam '{exam.title}' ({exam.course.code if exam.course else 'N/A'}) for revision. Comments: {comments}"
        )
        return Response({
            'detail': f"Examination '{exam.title}' has been sent back to the lecturer for revision with comments.",
            'review_status': exam.review_status,
            'dean_review_comments': exam.dean_review_comments,
            'is_approved_by_dean': False,
            'is_published': False,
            'reviewed_by_name': user.get_full_name() or user.username,
            'reviewed_at': exam.reviewed_at
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsRegistrar | IsAdmin | IsLecturer | IsFacultyAdmin | IsDean])
    def release_results(self, request, pk=None):
        exam = self.get_object()
        user = request.user
        if user.role == 'lecturer':
            assigned_cids = user.assigned_courses.values_list('id', flat=True)
            is_owner = (exam.lecturer == user)
            is_assigned = (exam.course_id in assigned_cids) or (exam.course_unit and exam.course_unit.lecturers.filter(id=user.id).exists())
            if not (is_owner or is_assigned):
                return Response({'detail': 'Permission Denied: You can only release or withhold results for your assigned exams.'}, status=status.HTTP_403_FORBIDDEN)
        exam.is_results_released = not exam.is_results_released
        exam.save()
        log_system_event(user, "EXAM_RESULTS_RELEASE_TOGGLED", level="AUDIT", details=f"Exam '{exam.title}' ({exam.course.code}) results released status set to {exam.is_results_released}")

        if exam.is_results_released:
            candidate_students = User.objects.filter(exam_attempts__exam=exam).distinct()
            for cand in candidate_students:
                create_notification(
                    recipient=cand,
                    sender=user,
                    title=f"📢 Exam Results Released: {exam.title}",
                    message=f"Official scorecards and results for examination '{exam.title}' ({getattr(exam.course, 'code', '')}) have been released.",
                    notification_type='results_released',
                    action_url=f"/dashboard/exams/{exam.id}/results/",
                    metadata={'exam_id': exam.id}
                )

        return Response({
            'detail': f"Exam results release status updated to: {'RELEASED TO STUDENTS' if exam.is_results_released else 'HIDDEN'}",
            'is_results_released': exam.is_results_released
        })

    @action(detail=True, methods=['get', 'post'], url_path='questions')
    def questions(self, request, pk=None):
        exam = self.get_object()
        user = request.user

        if request.method == 'GET':
            questions = list(exam.questions.all().order_by('section', 'order_index', 'id'))
            if user.role == 'student':
                # Shuffle exam questions for each student launch or attempt to have a different sequence of the same questions
                attempt = ExamAttempt.objects.filter(student=user, exam=exam).order_by('-started_at').first()
                seed_key = f"{attempt.id if attempt else user.id}_{user.id}_{exam.id}"
                rng = random.Random(seed_key)

                # Group questions by section, shuffle within each section, and flatten
                sections = collections.OrderedDict()
                for q in questions:
                    sec = getattr(q, 'section', 'A') or 'A'
                    sections.setdefault(sec, []).append(q)

                shuffled_questions = []
                for sec, q_list in sections.items():
                    sec_copy = list(q_list)
                    rng.shuffle(sec_copy)
                    shuffled_questions.extend(sec_copy)

                serializer = QuestionStudentSerializer(shuffled_questions, many=True)
            else:
                serializer = QuestionLecturerSerializer(questions, many=True)
            return Response(serializer.data)

        elif request.method == 'POST':
            if user.role not in ['lecturer', 'admin', 'platform_coordinator']:
                return Response({'detail': 'Only timetabled lecturers or administrators can add questions.'}, status=status.HTTP_403_FORBIDDEN)
            if user.role == 'lecturer':
                is_owner = (exam.lecturer == user) or (exam.course_unit and exam.course_unit.lecturers.filter(id=user.id).exists())
                if not is_owner:
                    return Response({'detail': 'Permission Denied: You can only add questions to your own timetabled exams.'}, status=status.HTTP_403_FORBIDDEN)
                if exam.is_approved_by_dean:
                    return Response({'detail': 'Permission Denied: Approved exams cannot be modified by the lecturer.'}, status=status.HTTP_403_FORBIDDEN)
            
            data = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data)
            data['exam'] = exam.id
            serializer = QuestionLecturerSerializer(data=data)
            serializer.is_valid(raise_exception=True)
            serializer.save()
            return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post', 'patch'], url_path='save_paper_config', permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator])
    def save_paper_config(self, request, pk=None):
        exam = self.get_object()
        user = request.user
        if user.role == 'lecturer':
            assigned_cids = user.assigned_courses.values_list('id', flat=True)
            is_owner = (
                exam.lecturer == user or
                exam.course_id in assigned_cids or
                (exam.course_unit and exam.course_unit.lecturers.filter(id=user.id).exists())
            )
            if not is_owner:
                return Response({'detail': 'Permission Denied: You can only configure your own timetabled exams.'}, status=status.HTTP_403_FORBIDDEN)
            scoring_only_keys = {'max_score', 'exam_weight_percentage', 'coursework_weight_percentage', 'pass_mark', 'pass_percentage'}
            req_keys = set(request.data.keys())
            is_scoring_only = bool(req_keys) and req_keys.issubset(scoring_only_keys)
            if exam.is_approved_by_dean and not is_scoring_only:
                return Response({'detail': 'Permission Denied: Approved exams cannot be modified unless approval is revoked. You can still update scoring settings (Max Score, Weights, Pass Mark).'}, status=status.HTTP_403_FORBIDDEN)

        update_fields = []
        if 'instructions' in request.data:
            exam.instructions = request.data.get('instructions') or ''
            update_fields.append('instructions')
        if 'sections_config' in request.data:
            sc = request.data.get('sections_config')
            if isinstance(sc, list):
                exam.sections_config = sc
                update_fields.append('sections_config')
        if 'title' in request.data and (request.data.get('title') or '').strip():
            exam.title = request.data.get('title').strip()
            update_fields.append('title')
        if 'pass_mark' in request.data or 'pass_percentage' in request.data:
            pm_val = request.data.get('pass_mark') if 'pass_mark' in request.data else request.data.get('pass_percentage')
            try:
                pm_float = float(pm_val)
                if 0.0 <= pm_float <= 100.0:
                    exam.pass_mark = pm_float
                    update_fields.append('pass_mark')
                else:
                    return Response({'detail': 'Pass mark must be a percentage between 0 and 100.'}, status=status.HTTP_400_BAD_REQUEST)
            except (ValueError, TypeError):
                return Response({'detail': 'Pass mark must be a valid number.'}, status=status.HTTP_400_BAD_REQUEST)
        if 'max_score' in request.data:
            raw_ms = request.data.get('max_score')
            if raw_ms in (None, '', 'null', 'None'):
                exam.max_score = None
                update_fields.append('max_score')
            else:
                try:
                    ms_float = float(raw_ms)
                    if ms_float <= 0.0:
                        return Response({'detail': 'Maximum exam score must be greater than 0.'}, status=status.HTTP_400_BAD_REQUEST)
                    exam.max_score = round(ms_float, 2)
                    update_fields.append('max_score')
                except (ValueError, TypeError):
                    return Response({'detail': 'Maximum exam score must be a valid number.'}, status=status.HTTP_400_BAD_REQUEST)
        if 'exam_weight_percentage' in request.data or 'coursework_weight_percentage' in request.data:
            raw_ew = request.data.get('exam_weight_percentage')
            raw_cw = request.data.get('coursework_weight_percentage')
            try:
                if raw_ew not in (None, ''):
                    ew_float = float(raw_ew)
                elif raw_cw not in (None, ''):
                    ew_float = 100.0 - float(raw_cw)
                else:
                    ew_float = 100.0
                if not (0.0 <= ew_float <= 100.0):
                    return Response({'detail': 'Exam contribution weight must be between 0 and 100%.'}, status=status.HTTP_400_BAD_REQUEST)
                exam.exam_weight_percentage = round(ew_float, 2)
                exam.coursework_weight_percentage = round(100.0 - exam.exam_weight_percentage, 2)
                update_fields.extend(['exam_weight_percentage', 'coursework_weight_percentage'])
            except (ValueError, TypeError):
                return Response({'detail': 'Exam contribution weight must be a valid number.'}, status=status.HTTP_400_BAD_REQUEST)
        if update_fields:
            exam.save(update_fields=list(dict.fromkeys(update_fields)))
            if any(f in update_fields for f in ['max_score', 'exam_weight_percentage', 'coursework_weight_percentage', 'pass_mark']):
                _recalculate_exam_attempts_for_scoring(exam)
        return Response(ExamSerializer(exam, context={'request': request}).data)

    @action(
        detail=True,
        methods=['post', 'patch'],
        url_path='update_scoring_settings',
        permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator | IsDean | IsFacultyAdmin]
    )
    def update_scoring_settings(self, request, pk=None):
        """
        Safely updates an exam's maximum score (e.g. 50, 60, 100), exam/coursework contribution
        weights (e.g. 60% / 40%), and pass mark WITHOUT changing date, time, questions, or Dean
        approval status — works seamlessly on approved, past, and ended exams and recalculates
        all existing submissions with zero data loss.
        """
        exam = self.get_object()
        user = request.user
        if user.role == 'lecturer':
            assigned_cids = user.assigned_courses.values_list('id', flat=True)
            is_owner_or_assigned = (
                exam.lecturer == user or
                exam.course_id in assigned_cids or
                (exam.course_unit and exam.course_unit.lecturers.filter(id=user.id).exists())
            )
            if not is_owner_or_assigned:
                return Response(
                    {'detail': 'Permission Denied: You can only manage scoring settings for your own or assigned exams.'},
                    status=status.HTTP_403_FORBIDDEN
                )
        elif user.role in ['dean', 'faculty_admin']:
            assigned_facs = get_user_assigned_faculties(user)
            exam_fac_id = exam.course.faculty_id if exam.course else (exam.course_unit.course.faculty_id if exam.course_unit and exam.course_unit.course else None)
            if assigned_facs.exists() and exam_fac_id and not assigned_facs.filter(id=exam_fac_id).exists():
                return Response(
                    {'detail': 'Permission Denied: This exam does not belong to your assigned faculty.'},
                    status=status.HTTP_403_FORBIDDEN
                )

        update_fields = []
        if 'max_score' in request.data:
            raw_ms = request.data.get('max_score')
            if raw_ms in (None, '', 'null', 'None'):
                exam.max_score = None
                update_fields.append('max_score')
            else:
                try:
                    ms_val = float(raw_ms)
                    if ms_val <= 0.0:
                        return Response({'detail': 'Maximum exam score must be greater than 0.'}, status=status.HTTP_400_BAD_REQUEST)
                    exam.max_score = round(ms_val, 2)
                    update_fields.append('max_score')
                except (ValueError, TypeError):
                    return Response({'detail': 'Maximum exam score must be a valid number.'}, status=status.HTTP_400_BAD_REQUEST)

        if 'exam_weight_percentage' in request.data or 'coursework_weight_percentage' in request.data:
            raw_ew = request.data.get('exam_weight_percentage')
            raw_cw = request.data.get('coursework_weight_percentage')
            try:
                if raw_ew not in (None, ''):
                    ew_val = float(raw_ew)
                elif raw_cw not in (None, ''):
                    ew_val = 100.0 - float(raw_cw)
                else:
                    ew_val = 100.0
                if not (0.0 <= ew_val <= 100.0):
                    return Response({'detail': 'Exam contribution weight must be between 0 and 100%.'}, status=status.HTTP_400_BAD_REQUEST)
                exam.exam_weight_percentage = round(ew_val, 2)
                exam.coursework_weight_percentage = round(100.0 - exam.exam_weight_percentage, 2)
                update_fields.extend(['exam_weight_percentage', 'coursework_weight_percentage'])
            except (ValueError, TypeError):
                return Response({'detail': 'Exam contribution weight must be a valid number.'}, status=status.HTTP_400_BAD_REQUEST)

        if 'pass_mark' in request.data or 'pass_percentage' in request.data:
            raw_pm = request.data.get('pass_mark') if 'pass_mark' in request.data else request.data.get('pass_percentage')
            try:
                pm_val = float(raw_pm)
                if not (0.0 <= pm_val <= 100.0):
                    return Response({'detail': 'Pass mark must be between 0 and 100.'}, status=status.HTTP_400_BAD_REQUEST)
                exam.pass_mark = round(pm_val, 2)
                update_fields.append('pass_mark')
            except (ValueError, TypeError):
                return Response({'detail': 'Pass mark must be a valid number.'}, status=status.HTTP_400_BAD_REQUEST)

        recalculated_count = 0
        if update_fields:
            exam.save(update_fields=list(dict.fromkeys(update_fields)))
            recalculated_count = _recalculate_exam_attempts_for_scoring(exam)
            log_system_event(
                user,
                "EXAM_SCORING_SETTINGS_UPDATED",
                level="AUDIT",
                details=(
                    f"Updated scoring settings for exam '{exam.title}' ({exam.course.code}) without altering schedule/date: "
                    f"Max Score={exam.max_score}, Exam Weight={exam.exam_weight_percentage}% (Coursework={exam.coursework_weight_percentage}%), "
                    f"Pass Mark={exam.pass_mark}. Recalculated {recalculated_count} existing attempt(s)."
                )
            )

        data = ExamSerializer(exam, context={'request': request}).data
        data['recalculated_attempts_count'] = recalculated_count
        return Response(data)

    def _extract_uploaded_image_map(self, request):
        import base64
        import json
        import mimetypes
        image_map = {}
        raw_map = request.data.get('image_map')
        if raw_map:
            if isinstance(raw_map, dict):
                image_map.update(raw_map)
            elif isinstance(raw_map, str):
                try:
                    parsed_m = json.loads(raw_map)
                    if isinstance(parsed_m, dict):
                        image_map.update(parsed_m)
                except Exception:
                    pass
        if hasattr(request, 'FILES'):
            for key in request.FILES:
                for f in request.FILES.getlist(key):
                    fname = f.name or ''
                    if fname.lower().endswith('.txt'):
                        continue
                    try:
                        mime, _ = mimetypes.guess_type(fname)
                        mime = mime or getattr(f, 'content_type', None) or 'image/png'
                        b64 = base64.b64encode(f.read()).decode('ascii')
                        data_uri = f"data:{mime};base64,{b64}"
                        image_map[fname] = data_uri
                        base = fname.split('/')[-1].split('\\')[-1]
                        image_map[base] = data_uri
                    except Exception:
                        pass
        return image_map

    @action(detail=False, methods=['get'], permission_classes=[permissions.AllowAny])
    def sample_txt_template(self, request):
        response = HttpResponse(SAMPLE_EXAM_QUESTION_PAPER_TEMPLATE, content_type='text/plain; charset=utf-8')
        response['Content-Disposition'] = 'attachment; filename="CIU_Sample_Question_Paper_Template.txt"'
        return response

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator])
    def import_txt_questions(self, request, pk=None):
        exam = self.get_object()
        if request.user.role == 'lecturer':
            is_owner = (exam.lecturer == request.user) or (exam.course_unit and exam.course_unit.lecturers.filter(id=request.user.id).exists())
            if not is_owner:
                return Response({'detail': 'Permission Denied: You can only import questions into exams that you created.'}, status=status.HTTP_403_FORBIDDEN)
            if exam.is_approved_by_dean:
                return Response({'detail': 'Permission Denied: Approved exams cannot be modified by the lecturer.'}, status=status.HTTP_403_FORBIDDEN)

        txt_file = request.FILES.get('file') or request.FILES.get('txt_file')
        txt_content = request.data.get('txt_text') or request.data.get('content') or request.data.get('text') or ''

        if txt_file:
            txt_content = txt_file.read().decode('utf-8-sig', errors='ignore')

        if not txt_content.strip():
            return Response({'detail': 'Please provide a .txt file or paste formatted question paper text.'}, status=status.HTTP_400_BAD_REQUEST)

        image_map = self._extract_uploaded_image_map(request)
        parsed_paper = parse_rich_exam_txt(txt_content, image_map=image_map)
        parsed_questions = parsed_paper['questions']
        if not parsed_questions:
            return Response({'detail': 'No valid questions were found in the text file. Please use the CIU Question Paper .TXT Template or Aiken format.'}, status=status.HTTP_400_BAD_REQUEST)

        exam_updated_fields = []
        if parsed_paper.get('instructions'):
            exam.instructions = parsed_paper['instructions']
            exam_updated_fields.append('instructions')
        if parsed_paper.get('sections_config'):
            existing_secs = list(exam.sections_config or [])
            existing_codes = {str(s.get('code', '')).upper() for s in existing_secs if isinstance(s, dict)}
            for new_sec in parsed_paper['sections_config']:
                c_upper = str(new_sec.get('code', '')).upper()
                if c_upper not in existing_codes:
                    existing_secs.append(new_sec)
                    existing_codes.add(c_upper)
                else:
                    for idx_s, es in enumerate(existing_secs):
                        if isinstance(es, dict) and str(es.get('code', '')).upper() == c_upper:
                            existing_secs[idx_s] = new_sec
                            break
            exam.sections_config = existing_secs
            exam_updated_fields.append('sections_config')
        if exam_updated_fields:
            exam.save(update_fields=exam_updated_fields)

        existing_count = exam.questions.count()
        created_objs = []
        for idx, q in enumerate(parsed_questions, start=1):
            q_type = q.get('question_type') or 'mcq'
            created_objs.append(Question(
                exam=exam,
                section=(q.get('section') or 'A').upper(),
                question_number=q.get('question_number') or str(existing_count + idx),
                question_type=q_type,
                question_text=q['question_text'],
                points=float(q.get('points') or 1.0),
                guidelines=q.get('guidelines') or '',
                option_a=q.get('option_a') or '',
                option_b=q.get('option_b') or '',
                option_c=(q.get('option_c') or 'N/A') if q_type == 'mcq' else (q.get('option_c') or ''),
                option_d=(q.get('option_d') or 'N/A') if q_type == 'mcq' else (q.get('option_d') or ''),
                correct_option=(q.get('correct_answer') or 'A') if q_type == 'mcq' else '',
                sub_parts=q.get('sub_parts') or [],
                table_data=q.get('table_data') or {},
                image_data=q.get('image_data') or '',
                image_caption=q.get('image_caption') or '',
                formula_data=q.get('formula_data') or '',
                allow_student_calculation=bool(q.get('allow_student_calculation') or q_type == 'calculation'),
                allow_student_table=bool(q.get('allow_student_table') or q_type == 'tabular'),
                allow_student_graph=bool(q.get('allow_student_graph') or any(k in (q.get('question_text') or '').lower() for k in ['plot', 'scatter plot', 'draw a graph', 'draw a normal', 'draw the curve', 'bell curve'])),
                order_index=existing_count + idx
            ))
        Question.objects.bulk_create(created_objs)

        secs_imported = sorted({obj.section for obj in created_objs})
        msg = f"Successfully translated & imported {len(created_objs)} questions across Section(s) {', '.join(secs_imported)} into exam '{exam.title}'."
        log_system_event(request.user, "EXAM_TXT_QUESTIONS_IMPORTED", level="INFO", details=msg)
        return Response({
            'detail': msg,
            'count': len(created_objs),
            'questions_imported': len(created_objs),
            'sections_imported': secs_imported,
            'instructions': exam.instructions,
            'sections_config': exam.sections_config,
            'questions': QuestionLecturerSerializer(exam.questions.all().order_by('section', 'order_index', 'id'), many=True).data
        })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator])
    def create_from_txt(self, request):
        from datetime import datetime
        txt_file = request.FILES.get('file') or request.FILES.get('txt_file')
        txt_content = request.data.get('txt_text') or request.data.get('content') or request.data.get('text') or ''
        title = request.data.get('title') or 'New Examination Paper'
        course_id = request.data.get('course') or request.data.get('course_id')
        course_unit_id = request.data.get('course_unit') or request.data.get('course_unit_id')
        tt_id = request.data.get('timetable') or request.data.get('timetable_id')
        duration_minutes = int(request.data.get('duration_minutes', 60))
        year_of_study = int(request.data.get('year_of_study', 0))
        semester = int(request.data.get('semester', 1))
        academic_year = request.data.get('academic_year') or '2026/2027'
        scheduled_start = request.data.get('scheduled_start') or None
        due_date = request.data.get('due_date') or None

        if txt_file:
            txt_content = txt_file.read().decode('utf-8-sig', errors='ignore')

        if not txt_content.strip():
            return Response({'detail': 'Please upload a .txt file or paste formatted question paper text.'}, status=status.HTTP_400_BAD_REQUEST)

        image_map = self._extract_uploaded_image_map(request)
        parsed_paper = parse_rich_exam_txt(txt_content, image_map=image_map)
        parsed_questions = parsed_paper['questions']
        if not parsed_questions:
            return Response({'detail': 'No valid questions were found in the text file. Please use the CIU Question Paper .TXT Template or Aiken format.'}, status=status.HTTP_400_BAD_REQUEST)

        course = Course.objects.filter(id=course_id).first() if course_id else None
        course_unit = CourseUnit.objects.filter(id=course_unit_id).first() if course_unit_id else None
        if not course and course_unit:
            course = course_unit.course

        if request.user.role not in ['admin', 'platform_coordinator', 'lecturer']:
            return Response({'detail': 'Permission Denied: Only timetabled Lecturers, System Administrators, and Platform Coordinators can set examinations.'}, status=status.HTTP_403_FORBIDDEN)

        timetable_obj = self._resolve_exam_timetable(request.user, course=course, course_unit=course_unit, timetable_id=tt_id)
        if request.user.role == 'lecturer':
            if not timetable_obj or not self._is_user_timetabled_for_slot(request.user, timetable_obj):
                return Response({'detail': 'Permission Denied: Exams can only be set without timetabling by administrators and platform coordinators. For lecturers, ensure your course unit has been scheduled on the Faculty Exam Timetable.'}, status=status.HTTP_403_FORBIDDEN)
            assigned_facs = get_user_assigned_faculties(request.user)
            scoped_courses = get_user_scoped_courses(request.user)
            if course and not scoped_courses.filter(id=course.id).exists():
                return Response({'detail': 'Permission Denied: You can only select from your assigned courses.'}, status=status.HTTP_403_FORBIDDEN)
            if course and assigned_facs.exists() and course.faculty_id and not assigned_facs.filter(id=course.faculty_id).exists():
                return Response({'detail': 'Permission Denied: You can only select courses from your assigned faculty.'}, status=status.HTTP_403_FORBIDDEN)

        if timetable_obj:
            existing_slot_exam = timetable_obj.exam if timetable_obj.exam_id else Exam.objects.filter(timetables=timetable_obj).first()
            if existing_slot_exam:
                return Response({
                    'detail': f"Duplicate Exam Prevented: An examination ('{existing_slot_exam.title}') has already been set for this timetabled slot ({timetable_obj.exam_date} {str(timetable_obj.start_time)[:5]}-{str(timetable_obj.end_time)[:5]}). Only one exam can be set per timetabled slot. Please edit or append questions to the existing exam paper instead."
                }, status=status.HTTP_400_BAD_REQUEST)
            course = timetable_obj.course or course
            course_unit = timetable_obj.course_unit or course_unit
            academic_year = timetable_obj.academic_year or academic_year
            semester = timetable_obj.semester or (course_unit.semester if course_unit else semester)
            year_of_study = timetable_obj.year_of_study or (course_unit.year_of_study if course_unit else year_of_study)
            if timetable_obj.exam_date and timetable_obj.start_time and timetable_obj.end_time:
                tz = timezone.get_current_timezone()
                dt_start = timezone.make_aware(datetime.combine(timetable_obj.exam_date, timetable_obj.start_time), tz)
                dt_end = timezone.make_aware(datetime.combine(timetable_obj.exam_date, timetable_obj.end_time), tz)
                scheduled_start = dt_start
                due_date = dt_end
                calc_dur = int((dt_end - dt_start).total_seconds() // 60)
                if calc_dur > 0:
                    duration_minutes = calc_dur

        if not course:
            course = Course.objects.first()

        if course_unit and course_unit.name and course_unit.name.lower() not in title.lower():
            title = f"{title} - {course_unit.name}"

        default_sections = parsed_paper.get('sections_config') or [
            {'code': 'A', 'title': 'SECTION A: Multiple Choice Questions (20 Marks)', 'instructions': 'Attempt ALL questions in this section.', 'total_marks': 20, 'compulsory': True},
            {'code': 'B', 'title': 'SECTION B: Calculations, Diagrams & Tabular Data (40 Marks)', 'instructions': 'Attempt ALL questions in this section. Show all formulas and workings.', 'total_marks': 40, 'compulsory': True},
            {'code': 'C', 'title': 'SECTION C: Structured Case Scenarios & Essays (40 Marks)', 'instructions': 'Answer ANY TWO (2) questions from this section.', 'total_marks': 40, 'compulsory': False},
        ]
        default_instructions = parsed_paper.get('instructions') or (
            "1. Read all instructions carefully before answering.\n"
            "2. Write clear, legible responses and show all calculation steps where applicable.\n"
            "3. Observe the compulsory and optional question rules indicated for each section."
        )

        target_approved = False
        target_approved_by = None
        target_approved_at = None
        target_published = False
        target_active = False

        if request.user.role in ['admin', 'platform_coordinator']:
            if request.data.get('is_approved_by_dean') is not None or request.data.get('is_approved') is not None or request.data.get('without_approval'):
                target_approved = bool(request.data.get('is_approved_by_dean') or request.data.get('is_approved') or request.data.get('without_approval'))
            elif request.data.get('is_published') is not None or request.data.get('is_active') is not None:
                target_approved = bool(request.data.get('is_published') or request.data.get('is_active'))
            
            if request.data.get('is_published') is not None or request.data.get('is_active') is not None:
                target_published = bool(request.data.get('is_published') or request.data.get('is_active'))
                target_active = target_published
            elif target_approved:
                target_published = True
                target_active = True

            if target_approved:
                target_approved_by = request.user
                target_approved_at = timezone.now()

        pass_mark_val = request.data.get('pass_mark') or request.data.get('pass_percentage') or parsed_paper.get('pass_mark') or 50.0
        try:
            pass_mark_val = float(pass_mark_val)
            if not (0.0 <= pass_mark_val <= 100.0):
                pass_mark_val = 50.0
        except (ValueError, TypeError):
            pass_mark_val = 50.0

        exam = Exam.objects.create(
            course=course,
            course_unit=course_unit,
            lecturer=request.user,
            title=title,
            duration_minutes=duration_minutes,
            pass_mark=pass_mark_val,
            year_of_study=year_of_study,
            semester=semester,
            academic_year=academic_year,
            scheduled_start=scheduled_start,
            due_date=due_date,
            instructions=default_instructions,
            sections_config=default_sections,
            is_active=target_active,
            is_published=target_published,
            is_approved_by_dean=target_approved,
            approved_by=target_approved_by,
            approved_at=target_approved_at
        )
        if timetable_obj and timetable_obj.exam_id != exam.id:
            timetable_obj.exam = exam
            timetable_obj.save(update_fields=['exam'])
        if timetable_obj and hasattr(timetable_obj, 'additional_courses') and timetable_obj.additional_courses.exists():
            for ac in timetable_obj.additional_courses.all():
                if ac != exam.course:
                    exam.additional_courses.add(ac)

        created_objs = []
        for idx, q in enumerate(parsed_questions, start=1):
            q_type = q.get('question_type') or 'mcq'
            created_objs.append(Question(
                exam=exam,
                section=(q.get('section') or 'A').upper(),
                question_number=q.get('question_number') or str(idx),
                question_type=q_type,
                question_text=q['question_text'],
                points=float(q.get('points') or 1.0),
                guidelines=q.get('guidelines') or '',
                option_a=q.get('option_a') or '',
                option_b=q.get('option_b') or '',
                option_c=(q.get('option_c') or 'N/A') if q_type == 'mcq' else (q.get('option_c') or ''),
                option_d=(q.get('option_d') or 'N/A') if q_type == 'mcq' else (q.get('option_d') or ''),
                correct_option=(q.get('correct_answer') or 'A') if q_type == 'mcq' else '',
                sub_parts=q.get('sub_parts') or [],
                table_data=q.get('table_data') or {},
                image_data=q.get('image_data') or '',
                image_caption=q.get('image_caption') or '',
                formula_data=q.get('formula_data') or '',
                allow_student_calculation=bool(q.get('allow_student_calculation') or q_type == 'calculation'),
                allow_student_table=bool(q.get('allow_student_table') or q_type == 'tabular'),
                allow_student_graph=bool(q.get('allow_student_graph') or any(k in (q.get('question_text') or '').lower() for k in ['plot', 'scatter plot', 'draw a graph', 'draw a normal', 'draw the curve', 'bell curve'])),
                order_index=idx
            ))
        Question.objects.bulk_create(created_objs)

        secs_imported = sorted({obj.section for obj in created_objs})
        msg = f"Successfully created draft exam '{exam.title}' with {len(created_objs)} questions across Section(s) {', '.join(secs_imported)}!"
        log_system_event(request.user, "EXAM_CREATED_FROM_TXT", level="INFO", details=msg)
        return Response({
            'detail': msg,
            'exam': ExamSerializer(exam).data,
            'questions_count': len(created_objs),
            'sections_imported': secs_imported
        }, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator | IsFacultyAdmin])
    def publish(self, request, pk=None):
        try:
            exam = self.get_object()
        except Exception:
            exam = Exam.objects.filter(pk=pk).first()
            if not exam:
                return Response({'detail': 'Exam not found.'}, status=status.HTTP_404_NOT_FOUND)

        user = request.user
        if user.role == 'lecturer':
            is_owner = (exam.lecturer == user) or (exam.course_unit and exam.course_unit.lecturers.filter(id=user.id).exists()) or (user.assigned_courses.filter(id=exam.course_id).exists())
            if not is_owner:
                raise serializers.ValidationError({"detail": "Permission Denied: Only the lecturer who set the exam can publish or unpublish it."})
        elif user.role in ['faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            exam_fac = exam.course.faculty if (exam.course and exam.course.faculty) else (exam.course_unit.course.faculty if (exam.course_unit and exam.course_unit.course) else None)
            if exam_fac and assigned_facs.exists() and exam_fac not in assigned_facs:
                raise serializers.ValidationError({"detail": "Permission Denied: Faculty Administrators can only publish exams for their respective faculties."})

        current_pub = bool(exam.is_published or exam.is_active)
        if request.data and 'is_published' in request.data:
            new_pub = bool(request.data.get('is_published'))
        else:
            new_pub = not current_pub
        exam.is_published = new_pub
        exam.is_active = new_pub
        if not new_pub:
            exam.is_approved_by_dean = False
            exam.approved_by = None
            exam.approved_at = None
        else:
            if user.role in ['admin', 'platform_coordinator']:
                # Admins and Platform Coordinators can set/publish exams without Dean approval
                exam.is_approved_by_dean = True
                exam.approved_by = user
                exam.approved_at = timezone.now()
        exam.save()
        log_system_event(user, f"Exam Publication Status set to {exam.is_published} for {exam.title}"[:150], level="INFO")
        return Response({
            'detail': f"Exam publication status set to {'PUBLISHED & APPROVED (Admin Privilege)' if (exam.is_published and exam.is_approved_by_dean) else ('PUBLISHED (Ready for Faculty Dean Approval)' if exam.is_published else 'DRAFT')}.",
            'is_published': exam.is_published,
            'is_active': exam.is_active,
            'is_approved_by_dean': exam.is_approved_by_dean
        })

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsDean])
    def preview_scorecard(self, request, pk=None):
        try:
            exam = self.get_object()
        except Exception:
            exam = Exam.objects.filter(pk=pk).first()
            if not exam:
                return Response({'detail': 'Exam not found.'}, status=status.HTTP_404_NOT_FOUND)

        questions = exam.questions.all().order_by('section', 'order_index', 'id')
        questions_data = QuestionLecturerSerializer(questions, many=True).data
        lec_name = (exam.lecturer.get_full_name() or exam.lecturer.username) if exam.lecturer else 'Author'
        appr_name = (exam.approved_by.get_full_name() or exam.approved_by.username) if exam.approved_by else None
        rev_name = (exam.reviewed_by.get_full_name() or exam.reviewed_by.username) if getattr(exam, 'reviewed_by', None) else None

        exam_attempts = ExamAttempt.objects.filter(exam=exam, completed_at__isnull=False)
        total_candidates = exam_attempts.count()
        graded_count = exam_attempts.filter(is_graded=True).count()
        avg_score = exam_attempts.filter(is_graded=True).aggregate(models.Avg('score'))['score__avg']
        passed_count = exam_attempts.filter(is_graded=True, passed=True).count()
        performance_summary = {
            'total_candidates': total_candidates,
            'graded_count': graded_count,
            'ungraded_count': total_candidates - graded_count,
            'avg_score': round(avg_score, 1) if avg_score is not None else None,
            'pass_rate': round(passed_count / graded_count * 100.0, 1) if graded_count > 0 else 0.0
        }

        return Response({
            'id': exam.id,
            'title': exam.title,
            'course_code': exam.course.code if exam.course else 'GENERAL',
            'course_name': exam.course.name if exam.course else 'General Examination',
            'course_unit_code': exam.course_unit.code if exam.course_unit else None,
            'course_unit_name': exam.course_unit.name if exam.course_unit else None,
            'academic_year': exam.academic_year,
            'semester': exam.semester,
            'lecturer': exam.lecturer_id,
            'lecturer_name': lec_name,
            'duration_minutes': exam.duration_minutes,
            'scheduled_start': exam.scheduled_start,
            'due_date': exam.due_date,
            'year_of_study': exam.year_of_study,
            'instructions': exam.instructions or '',
            'sections_config': exam.sections_config or [],
            'is_published': bool(exam.is_published or exam.is_active),
            'is_approved_by_dean': bool(exam.is_approved_by_dean),
            'approved_by_name': appr_name,
            'approved_at': exam.approved_at,
            'review_status': getattr(exam, 'review_status', 'pending_approval' if exam.is_published else 'draft'),
            'dean_review_comments': getattr(exam, 'dean_review_comments', None),
            'reviewed_by_name': rev_name,
            'reviewed_at': getattr(exam, 'reviewed_at', None),
            'performance_summary': performance_summary,
            'is_results_released': bool(exam.is_results_released),
            'total_questions': questions.count(),
            'paper_total_points': round(sum(float(q.points or 0.0) for q in questions), 2),
            'max_score': float(exam.max_score) if (exam.max_score is not None and float(exam.max_score) > 0) else None,
            'effective_max_score': round(float(exam.max_score), 2) if (exam.max_score is not None and float(exam.max_score) > 0) else round(sum(float(q.points or 0.0) for q in questions), 2),
            'exam_weight_percentage': float(exam.exam_weight_percentage if exam.exam_weight_percentage is not None else 100.0),
            'coursework_weight_percentage': float(exam.coursework_weight_percentage if exam.coursework_weight_percentage is not None else 0.0),
            'pass_mark': float(exam.pass_mark) if exam.pass_mark is not None else 0.0,
            'pass_percentage': float(exam.pass_mark) if exam.pass_mark is not None else 0.0,
            'questions': questions_data,
            'preview_mode': True,
            'card_type': 'exam_scorecard'
        })

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def export_txt(self, request, pk=None):
        if request.user.role == 'student':
            return Response({'detail': 'Unauthorized: Students are not permitted to export question papers.'}, status=status.HTTP_403_FORBIDDEN)
        exam = self.get_object()
        
        lines = []
        lines.append("=" * 80)
        lines.append("CLARKE INTERNATIONAL UNIVERSITY (CIU)")
        lines.append(f"EXAMINATION QUESTION PAPER: {exam.title.upper()}")
        lines.append("=" * 80)
        lines.append(f"Course: {exam.course.name} ({exam.course.code})")
        if exam.course_unit:
            lines.append(f"Course Unit: {exam.course_unit.name} ({exam.course_unit.code})")
        lines.append(f"Lecturer: {exam.lecturer.get_full_name() or exam.lecturer.username}")
        lines.append(f"Academic Year: {exam.academic_year or 'All'} | Semester: {exam.semester or 'All'}")
        lines.append(f"Duration: {exam.duration_minutes} minutes")
        lines.append(f"Pass Mark: {exam.pass_mark}%")
        lines.append(f"Special Examination: {'Yes (Restricted to specific designated students)' if exam.is_special else 'No (Open to all enrolled students)'}")
        if exam.is_special:
            stud_names = [f"{s.get_full_name() or s.username} ({s.registration_number or s.username})" for s in exam.special_students.all()]
            lines.append(f"Authorized Students ({len(stud_names)}): {', '.join(stud_names) if stud_names else 'None specified'}")
        lines.append(f"Scheduled Start: {exam.scheduled_start.strftime('%Y-%m-%d %H:%M EAT') if exam.scheduled_start else 'Not set'}")
        lines.append(f"Due Date: {exam.due_date.strftime('%Y-%m-%d %H:%M EAT') if exam.due_date else 'Not set'}")
        lines.append("=" * 80)
        lines.append("")
        if exam.instructions:
            lines.append("CANDIDATE INSTRUCTIONS:")
            lines.append(exam.instructions.strip())
            lines.append("-" * 80)
            lines.append("")

        questions = exam.questions.all().order_by('section', 'order_index', 'id')
        lines.append(f"TOTAL QUESTIONS: {questions.count()}")
        lines.append("")

        sections_map = {str(s.get('code') or s.get('id') or '').upper(): s for s in (exam.sections_config or []) if isinstance(s, dict)}
        current_sec = None

        for idx, q in enumerate(questions, start=1):
            sec_id = (q.section or 'A').upper()
            if sec_id != current_sec:
                current_sec = sec_id
                sec_info = sections_map.get(sec_id, {})
                sec_title = sec_info.get('title') or f"SECTION {sec_id}"
                if not sec_title.upper().startswith(f"SECTION {sec_id}"):
                    sec_title = f"SECTION {sec_id}: {sec_title}"
                sec_inst = sec_info.get('instructions') or ""
                lines.append("=" * 80)
                lines.append(f"{sec_title}")
                if sec_inst:
                    lines.append(f"SECTION INSTRUCTIONS: {sec_inst}")
                lines.append("=" * 80)
                lines.append("")

            q_num_label = q.question_number or str(idx)
            lines.append(f"Q{q_num_label}. [TYPE: {q.question_type}] [MARKS: {q.points}] {q.question_text.strip()}")
            if q.formula_data:
                lines.append(f"FORMULA: {q.formula_data.strip()}")
            if q.image_data:
                lines.append(f"IMAGE: {q.image_data.strip()}")
            if q.image_caption:
                lines.append(f"IMAGE_CAPTION: {q.image_caption.strip()}")
            if q.table_data and isinstance(q.table_data, dict):
                t_title = q.table_data.get('title') or 'Data Table'
                lines.append(f"TABLE_TITLE: {t_title}")
                headers = q.table_data.get('headers') or []
                if headers:
                    lines.append("| " + " | ".join(str(h) for h in headers) + " |")
                for row in (q.table_data.get('rows') or []):
                    if isinstance(row, list):
                        lines.append("| " + " | ".join(str(c) for c in row) + " |")
            if q.sub_parts and isinstance(q.sub_parts, list):
                for sp in q.sub_parts:
                    if isinstance(sp, dict):
                        raw_lbl = str(sp.get('label', 'a')).strip()
                        lbl = raw_lbl if raw_lbl.startswith('(') else f"({raw_lbl})"
                        pts_val = sp.get('marks') if sp.get('marks') is not None else sp.get('points', 0)
                        lines.append(f"{lbl} {sp.get('text', '')} [{pts_val} marks]")
            if q.allow_student_calculation:
                lines.append("ALLOW_STUDENT_CALCULATION: YES")
            if q.allow_student_table:
                lines.append("ALLOW_STUDENT_TABLE: YES")
            if getattr(q, 'allow_student_graph', False):
                lines.append("ALLOW_STUDENT_GRAPH: YES")
            if q.question_type == 'mcq':
                if q.option_a:
                    lines.append(f"A. {q.option_a.strip()}")
                if q.option_b:
                    lines.append(f"B. {q.option_b.strip()}")
                if q.option_c:
                    lines.append(f"C. {q.option_c.strip()}")
                if q.option_d:
                    lines.append(f"D. {q.option_d.strip()}")
                lines.append(f"ANSWER: {q.correct_option}")
            elif q.guidelines:
                lines.append(f"MARKING GUIDE: {q.guidelines.strip()}")
            lines.append("")
            
        content = "\n".join(lines)
        safe_title = "".join(c for c in exam.title if c.isalnum() or c in (' ', '_', '-')).strip().replace(' ', '_')
        filename = f"{exam.course.code}_{safe_title}_Exam.txt"
        response = HttpResponse(content, content_type='text/plain; charset=utf-8')
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        return response

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsStudent])
    def start_attempt(self, request, pk=None):
        try:
            exam = self.get_object()
        except Exception:
            exam = Exam.objects.filter(pk=pk).first()
            if not exam:
                return Response({'detail': 'Exam not found.'}, status=status.HTTP_404_NOT_FOUND)
        student = request.user
        now = timezone.now()

        # Check for active attempt first to allow seamless resumption after blackout/browser close
        active_exam_attempt = ExamAttempt.objects.filter(student=student, exam=exam, completed_at__isnull=True).first()
        if active_exam_attempt:
            effective_stop = None
            if active_exam_attempt.started_at and exam.duration_minutes:
                effective_stop = active_exam_attempt.started_at + timezone.timedelta(minutes=exam.duration_minutes)
            if exam.due_date:
                effective_stop = min(effective_stop, exam.due_date) if effective_stop else exam.due_date

            grace_cutoff = (effective_stop + timezone.timedelta(minutes=3)) if effective_stop else None
            if grace_cutoff and now > grace_cutoff:
                auto_finalize_expired_attempts(exam=exam, student=student)
                return Response({'detail': 'Your examination period and 3-minute grace period have expired. Your attempt has been submitted.'}, status=status.HTTP_400_BAD_REQUEST)

            started_at_eat = timezone.localtime(active_exam_attempt.started_at).strftime('%Y-%m-%d %H:%M:%S EAT') if active_exam_attempt.started_at else 'Unknown'
            log_system_event(
                student,
                "EXAM_ATTEMPT_RESUMED",
                level="INFO",
                details=f"Exam '{exam.title}' attempt resumed by student {student.username} after blackout or disconnect. Original Student Started (EAT): {started_at_eat}."
            )
            return Response(ExamAttemptSerializer(active_exam_attempt, context={'request': request}).data)

        if student.must_change_password:
            log_system_event(
                student,
                "EXAM_LAUNCH_BLOCKED_OTP_PASSWORD_CHANGE_REQUIRED",
                level="WARNING",
                details=f"Exam launch blocked for student {student.username} ({exam.title}): Initial one-time password change required. Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': 'Security Requirement: You must change your initial one-time password before starting any examination. Please set your new password.'}, status=status.HTTP_403_FORBIDDEN)

        # Special Exam Check: if exam is special, student must be in special_students!
        if exam.is_special and not exam.special_students.filter(id=student.id).exists():
            log_system_event(
                student,
                "EXAM_LAUNCH_BLOCKED_SPECIAL_RESTRICTION",
                level="WARNING",
                details=f"Exam launch blocked for student {student.username} ({exam.title}): Special examination restricted to designated students. Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': 'Exam Access Denied: This is a special examination restricted to designated students.'}, status=status.HTTP_403_FORBIDDEN)

        # Fee Gate: Exam requires 100% full tuition clearance or CIU Cleared Students API verification!
        acad = getattr(exam, 'academic_year', None) or getattr(student, 'academic_year', '2026/2027') or '2026/2027'
        sem = str(exam.semester if exam.semester in [1, 2] else (student.semester or 1))
        clearance = check_student_clearance(student, examtype="EXAMS", acad=acad, sem=sem)
        if not clearance['is_exam_cleared']:
            log_system_event(
                student,
                "EXAM_LAUNCH_BLOCKED_FEE_GATE",
                level="WARNING",
                details=f"Exam launch blocked for student {student.username} ({exam.title}): 100% tuition clearance required (Current: {clearance['tuition_paid_percentage']}% via {clearance['source']}). Student Started (EAT) time was NOT logged."
            )
            return Response({
                'detail': f"Exam Access Denied: 100% tuition clearance or CIU Cleared Students API verification is required to sit for final examinations. Current clearance: {clearance['tuition_paid_percentage']}% ({clearance['source']})."
            }, status=status.HTTP_403_FORBIDDEN)

        # Dean Approval check (PDF Requirement: available upon respective dean approval)
        if not (exam.is_approved_by_dean or exam.review_status == 'approved'):
            log_system_event(
                student,
                "EXAM_LAUNCH_BLOCKED_DEAN_APPROVAL",
                level="WARNING",
                details=f"Exam launch blocked for student {student.username} ({exam.title}): Pending Faculty Dean approval. Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': 'Exam Access Denied: This examination is pending approval from the Faculty Dean and is not yet available.'}, status=status.HTTP_400_BAD_REQUEST)

        if not exam.is_published and not exam.is_active:
            log_system_event(
                student,
                "EXAM_LAUNCH_BLOCKED_UNPUBLISHED",
                level="WARNING",
                details=f"Exam launch blocked for student {student.username} ({exam.title}): Exam is not published or active. Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': 'Exam Access Denied: This exam is currently not published.'}, status=status.HTTP_400_BAD_REQUEST)

        # Scheduled Date & Time Availability check (Ugandan East Africa Time UTC+3)
        now = timezone.now()
        if exam.scheduled_start and now < exam.scheduled_start:
            log_system_event(
                student,
                "EXAM_LAUNCH_BLOCKED_PREMATURE",
                level="WARNING",
                details=f"Exam launch blocked for student {student.username} ({exam.title}): Scheduled for {exam.scheduled_start.strftime('%Y-%m-%d %H:%M')} EAT (not yet open). Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': f'Exam Access Denied: This exam is scheduled for {exam.scheduled_start.strftime("%Y-%m-%d %H:%M")} EAT and is not yet open.'}, status=status.HTTP_400_BAD_REQUEST)

        if exam.due_date and now > exam.due_date:
            log_system_event(
                student,
                "EXAM_LAUNCH_BLOCKED_TIME_EXPIRED",
                level="WARNING",
                details=f"Exam launch blocked for student {student.username} ({exam.title}): Submission deadline passed ({exam.due_date.strftime('%Y-%m-%d %H:%M')} EAT). Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': 'Exam Access Denied: The deadline for submitting this exam has passed.'}, status=status.HTTP_400_BAD_REQUEST)

        if exam.scheduled_start and exam.duration_minutes:
            exam_cutoff = exam.scheduled_start + timezone.timedelta(minutes=exam.duration_minutes + 3)
            if now > exam_cutoff:
                log_system_event(
                    student,
                    "EXAM_LAUNCH_BLOCKED_TIME_EXPIRED",
                    level="WARNING",
                    details=f"Exam launch blocked for student {student.username} ({exam.title}): Examination window and 3-minute grace period expired. Student Started (EAT) time was NOT logged."
                )
                return Response({'detail': 'Exam Access Denied: The examination period has expired.'}, status=status.HTTP_400_BAD_REQUEST)

        # Auto-finalize any elapsed attempts
        auto_finalize_expired_attempts(exam=exam, student=student)

        # Late attempt detection (attempt started after scheduled stop time)
        is_late = False
        if exam.scheduled_start:
            stop_time = exam.scheduled_start + timezone.timedelta(minutes=exam.duration_minutes)
            if now > stop_time:
                is_late = True

        attempt = ExamAttempt.objects.create(student=request.user, exam=exam, is_late=is_late)
        started_at_eat = timezone.localtime(attempt.started_at).strftime('%Y-%m-%d %H:%M:%S EAT')
        log_system_event(
            student,
            "EXAM_LAUNCH_SUCCESS",
            level="AUDIT",
            details=f"Exam '{exam.title}' launched successfully by student {student.username}. Student Started (EAT): {started_at_eat}."
        )
        return Response(ExamAttemptSerializer(attempt, context={'request': request}).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], url_path='allow-reattempt', permission_classes=[permissions.IsAuthenticated])
    def allow_reattempt(self, request, pk=None):
        exam = self.get_object()
        user = request.user
        if user.role not in ['admin', 'platform_coordinator'] and not user.is_superuser:
            return Response(
                {'detail': 'Permission Denied: Only system administrators can allow examination reattempts.'},
                status=status.HTTP_403_FORBIDDEN
            )
        attempt_id = request.data.get('attempt_id')
        student_id = request.data.get('student_id')
        attempt = None
        if attempt_id:
            attempt = ExamAttempt.objects.filter(exam=exam, id=attempt_id).first()
        elif student_id:
            attempt = ExamAttempt.objects.filter(exam=exam, student_id=student_id).order_by('-started_at').first()
        if not attempt:
            return Response({'detail': 'Exam attempt not found.'}, status=status.HTTP_404_NOT_FOUND)

        view = ExamAttemptViewSet()
        view.request = request
        view.kwargs = {'pk': attempt.id}
        view.format_kwarg = None
        return view.allow_reattempt(request, pk=attempt.id)

    @action(detail=True, methods=['get'], permission_classes=[permissions.AllowAny])
    def export_csv(self, request, pk=None):
        authenticate_token_param(request)
        allowed_roles = ['admin', 'platform_coordinator', 'lecturer', 'dean', 'dvc', 'vc', 'registrar', 'faculty_admin', 'faculty_secretary']
        if not request.user or not request.user.is_authenticated or (request.user.role not in allowed_roles and not request.user.is_superuser):
            return Response({'detail': 'Authentication credentials were not provided or unauthorized.'}, status=status.HTTP_401_UNAUTHORIZED)

        exam = self.get_object()
        if request.user.role == 'lecturer':
            assigned_cids = request.user.assigned_courses.values_list('id', flat=True)
            is_owner = (exam.lecturer == request.user)
            is_assigned = (exam.course_id in assigned_cids) or (exam.course_unit and exam.course_unit.lecturers.filter(id=request.user.id).exists())
            if not (is_owner or is_assigned):
                return Response({'detail': 'Permission Denied: You can only export submissions from your assigned exams.'}, status=status.HTTP_403_FORBIDDEN)
        attempts = exam.attempts.select_related('student', 'student__faculty', 'exam', 'exam__course', 'exam__course__faculty', 'exam__course_unit').all()

        headers, rows = _build_exam_results_export_rows(attempts)
        response = HttpResponse(content_type='text/csv; charset=utf-8')
        response['Content-Disposition'] = f'attachment; filename="Exam_Results_{exam.course.code}_{exam.id}.csv"'
        writer = csv.writer(response)
        writer.writerow(headers)
        for r in rows:
            writer.writerow(r)
        return response

    @action(detail=True, methods=['get'], url_path='export_excel', permission_classes=[permissions.AllowAny])
    def export_excel(self, request, pk=None):
        authenticate_token_param(request)
        allowed_roles = ['admin', 'platform_coordinator', 'lecturer', 'dean', 'dvc', 'vc', 'registrar', 'faculty_admin', 'faculty_secretary']
        if not request.user or not request.user.is_authenticated or (request.user.role not in allowed_roles and not request.user.is_superuser):
            return Response({'detail': 'Authentication credentials were not provided or unauthorized.'}, status=status.HTTP_401_UNAUTHORIZED)

        exam = self.get_object()
        if request.user.role == 'lecturer':
            assigned_cids = request.user.assigned_courses.values_list('id', flat=True)
            is_owner = (exam.lecturer == request.user)
            is_assigned = (exam.course_id in assigned_cids) or (exam.course_unit and exam.course_unit.lecturers.filter(id=request.user.id).exists())
            if not (is_owner or is_assigned):
                return Response({'detail': 'Permission Denied: You can only export submissions from your assigned exams.'}, status=status.HTTP_403_FORBIDDEN)
        attempts = exam.attempts.select_related('student', 'student__faculty', 'exam', 'exam__course', 'exam__course__faculty', 'exam__course_unit').all()

        headers, rows = _build_exam_results_export_rows(attempts)
        return _build_excel_http_response(
            headers=headers,
            rows=rows,
            filename=f"Exam_Results_{exam.course.code}_{exam.id}.xlsx",
            sheet_title=f"{exam.course.code} Results"
        )

    @action(detail=True, methods=['get'], url_path='download_results', permission_classes=[permissions.AllowAny])
    def download_results(self, request, pk=None):
        return self.export_csv(request, pk)

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsLecturer | IsFacultyAdmin)])
    def bulk_delete(self, request):
        user = request.user
        exam_ids = request.data.get('exam_ids') or request.data.get('ids', [])
        if not exam_ids:
            return Response({'detail': 'exam_ids list is required.'}, status=status.HTTP_400_BAD_REQUEST)
        qs = self.get_queryset().filter(id__in=exam_ids)
        if user.role == 'lecturer':
            qs = qs.filter(lecturer=user)
        count = qs.count()
        if count == 0:
            return Response({'detail': 'No matching exams found to delete.'}, status=status.HTTP_404_NOT_FOUND)
        qs.delete()
        log_system_event(user, "BULK_EXAM_DELETE_SUCCESS", level="AUDIT", details=f"Deleted {count} exam(s) in bulk.")
        return Response({'detail': f'Successfully deleted {count} examination(s).', 'count': count})

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsPlatformCoordinator | IsLecturer | IsFacultyAdmin)])
    def bulk_publish(self, request):
        user = request.user
        exam_ids = request.data.get('exam_ids') or request.data.get('ids', [])
        is_published = request.data.get('is_published', True)
        if not exam_ids:
            return Response({'detail': 'exam_ids list is required.'}, status=status.HTTP_400_BAD_REQUEST)
        valid_ids = [int(x) for x in exam_ids if str(x).isdigit()]
        if not valid_ids:
            return Response({'detail': 'No valid exam IDs provided.'}, status=status.HTTP_400_BAD_REQUEST)
        qs = Exam.objects.filter(id__in=valid_ids)
        if user.role == 'lecturer':
            qs = qs.filter(models.Q(lecturer=user) | models.Q(course_unit__lecturers=user))
        elif user.role in ['faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            if assigned_facs.exists():
                qs = qs.filter(models.Q(course__faculty__in=assigned_facs) | models.Q(course_unit__course__faculty__in=assigned_facs))
        if is_published and user.role in ['admin', 'platform_coordinator']:
            count = qs.update(is_published=True, is_active=True, is_approved_by_dean=True, approved_by=user, approved_at=timezone.now())
        elif not is_published:
            count = qs.update(is_published=False, is_active=False, is_approved_by_dean=False, approved_by=None, approved_at=None)
        else:
            count = qs.update(is_published=is_published, is_active=is_published)
        status_label = "published" if is_published else "unpublished"
        log_system_event(user, "BULK_EXAM_PUBLISH_SUCCESS", level="AUDIT", details=f"Bulk {status_label} {count} exam(s)."[:150])
        return Response({'detail': f'Successfully {status_label} {count} examination(s).', 'count': count, 'is_published': is_published})

def _recalculate_exam_attempts_for_scoring(exam):
    """
    Safely recalculates score and pass/fail status across all existing completed attempts
    for an exam after its max_score, exam_weight_percentage, or pass_mark is updated.
    Never modifies student answers, structured_grades, or include_in_total selections.
    """
    from .serializers import _compute_attempt_points_breakdown

    pass_mark = float(exam.pass_mark) if exam.pass_mark is not None else 0.0
    updated_count = 0
    for att in ExamAttempt.objects.filter(exam=exam, completed_at__isnull=False):
        if hasattr(att, '_cached_points_breakdown_exam'):
            delattr(att, '_cached_points_breakdown_exam')
        breakdown = _compute_attempt_points_breakdown(att, assessment_type='exam')
        new_score = breakdown['final_score']
        new_passed = bool(new_score >= pass_mark) if att.is_graded else False
        if att.score != new_score or att.passed != new_passed:
            att.score = new_score
            att.passed = new_passed
            att.save(update_fields=['score', 'passed'])
            updated_count += 1
    return updated_count


def _build_exam_results_export_rows(attempts):
    """
    Build standardized, zero-hardcoded export rows for Exam Results (CSV & Excel),
    including considered points, configured exam max score, percentage, exam/coursework
    contribution weights, weighted contribution, excluded optional questions, pass/fail,
    and accurate EAT timing + proctoring telemetry.
    """
    from .serializers import _compute_attempt_points_breakdown

    headers = [
        'Student Username', 'Full Name', 'Reg Number', 'Email', 'Faculty',
        'Course Code', 'Course Unit', 'Exam Title',
        'Points Scored (Considered)', 'Exam Max Score (Out Of)', 'Raw Paper Total Points',
        'Excluded Optional Questions', 'Percentage Score (%)',
        'Exam Weight (%)', 'Coursework Weight (%)', 'Weighted Exam Contribution (%)',
        'Final Recorded Score', 'Pass Mark', 'Grading Status', 'Passed Status',
        'Start Time (EAT)', 'Submitted At (EAT)', 'Submission Type',
        'Tab Switches', 'Camera Violations', 'Camera State', 'Is Late', 'Late Reason', 'Status'
    ]
    rows = []
    for att in attempts:
        exam = att.exam
        breakdown = _compute_attempt_points_breakdown(att, assessment_type='exam')
        pass_mark = float(exam.pass_mark) if (exam and exam.pass_mark is not None) else 0.0
        att_score = float(att.score or 0.0)
        att_passed = bool(att_score >= pass_mark) if att.is_graded else None

        fac_name = ''
        if att.student and att.student.faculty:
            fac_name = att.student.faculty.name
        elif exam and exam.course and exam.course.faculty:
            fac_name = exam.course.faculty.name

        unit_label = ''
        if exam and exam.course_unit:
            unit_label = f"{exam.course_unit.code} - {exam.course_unit.name}"

        start_eat = timezone.localtime(att.started_at).strftime('%Y-%m-%d %H:%M:%S EAT') if att.started_at else 'N/A'
        sub_eat = timezone.localtime(att.completed_at).strftime('%Y-%m-%d %H:%M:%S EAT') if att.completed_at else 'In Progress'

        rows.append([
            att.student.username if att.student else 'N/A',
            att.student.get_full_name() if att.student else 'N/A',
            (att.student.reg_number or att.student.registration_number or 'N/A') if att.student else 'N/A',
            att.student.email if att.student else '',
            fac_name,
            exam.course.code if (exam and exam.course) else '',
            unit_label,
            exam.title if exam else '',
            breakdown['earned_points'],
            breakdown['effective_max_score'],
            breakdown['total_points'],
            len(breakdown.get('excluded_question_ids') or []),
            breakdown['computed_score_percentage'],
            breakdown['exam_weight_percentage'],
            breakdown['coursework_weight_percentage'],
            breakdown['weighted_contribution'],
            att_score,
            pass_mark,
            'Graded' if att.is_graded else 'Ungraded',
            ('PASSED' if att_passed else 'FAILED') if att.is_graded else 'UNGRADED',
            start_eat,
            sub_eat,
            att.get_submission_type_display_safe(),
            att.tab_switches_count,
            getattr(att, 'camera_violation_count', 0) or 0,
            getattr(att, 'camera_state', 'unknown') or 'unknown',
            'YES' if att.is_late else 'NO',
            att.late_submission_reason or '',
            'Completed' if att.completed_at else 'In Progress',
        ])
    return headers, rows


def _build_excel_http_response(headers, rows, filename='Exam_Results.xlsx', sheet_title='Exam Results'):
    """Generate a clean, styled .xlsx workbook using openpyxl (cross-platform Windows & Ubuntu)."""
    import io
    import openpyxl
    from openpyxl.styles import Font, PatternFill, Alignment

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = str(sheet_title)[:31]

    header_fill = PatternFill(start_color='1E3A5F', end_color='1E3A5F', fill_type='solid')
    header_font = Font(bold=True, color='FFFFFF', size=10)

    ws.append(headers)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)

    for r in rows:
        ws.append(r)

    ws.freeze_panes = 'A2'
    for col_idx, col_cells in enumerate(ws.columns, start=1):
        max_len = max((len(str(c.value or '')) for c in col_cells), default=10)
        ws.column_dimensions[openpyxl.utils.get_column_letter(col_idx)].width = min(max(max_len + 3, 12), 42)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)

    response = HttpResponse(
        buf.getvalue(),
        content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    return response


def _merge_attempt_answers(existing_answers, incoming_answers):
    """
    Non-destructive answer merger ensuring zero student data/progress loss across
    autosaves, power blackouts, network drops, and reconnections.
    Preserves previously saved text, attached tables, and plotted graphs unless
    explicitly superseded with non-empty data.
    """
    merged = dict(existing_answers or {})
    if not isinstance(incoming_answers, dict):
        return merged

    for raw_k, new_val in incoming_answers.items():
        k = str(raw_k)
        old_val = merged.get(k)

        if new_val is None:
            continue

        if isinstance(old_val, dict) and isinstance(new_val, dict):
            combined = dict(old_val)
            for sub_k, sub_v in new_val.items():
                if sub_v is None:
                    continue
                if sub_k == 'text':
                    # Keep non-empty text or allow explicit edit when non-empty
                    if str(sub_v).strip() != '' or not str(old_val.get('text', '')).strip():
                        combined['text'] = sub_v
                elif sub_k in ('table_data', 'table', 'graph_image'):
                    if sub_v:
                        combined[sub_k] = sub_v
                else:
                    combined[sub_k] = sub_v
            merged[k] = combined
        elif isinstance(old_val, dict) and isinstance(new_val, str):
            # Preserve existing table_data/graph_image if incoming is plain string
            combined = dict(old_val)
            if new_val.strip() != '' or not str(old_val.get('text', '')).strip():
                combined['text'] = new_val
            merged[k] = combined
        elif isinstance(new_val, str):
            if new_val.strip() != '' or not (isinstance(old_val, str) and old_val.strip()):
                merged[k] = new_val
        else:
            merged[k] = new_val

    return merged


def _log_assessment_telemetry_events(user, assessment_type, paper_title, attempt_id, events, answered_count=None):
    """Record client-side inactivity, network loss/recovery, and progress checkpoint events into SystemLog."""
    if not isinstance(events, list) or not events:
        return 0
    prefix = 'EXAM' if assessment_type == 'exam' else 'TEST'
    logged = 0
    for ev in events[:25]:
        if not isinstance(ev, dict):
            continue
        ev_type = str(ev.get('event_type') or ev.get('type') or 'PROGRESS').strip().upper()
        client_ts = ev.get('client_timestamp') or ev.get('timestamp') or ''
        details_msg = str(ev.get('details') or '').strip()
        idle_secs = ev.get('idle_seconds')
        offline_secs = ev.get('offline_duration_seconds')
        ev_answered = ev.get('answered_count', answered_count)

        if ev_type in ('NETWORK_LOST', 'OFFLINE'):
            action = f"{prefix}_NETWORK_LOST"
            level = 'WARNING'
        elif ev_type in ('NETWORK_RESTORED', 'ONLINE', 'RECONNECTED'):
            action = f"{prefix}_NETWORK_RESTORED"
            level = 'AUDIT'
        elif ev_type in ('INACTIVITY_DETECTED', 'INACTIVE', 'IDLE'):
            action = f"{prefix}_INACTIVITY_DETECTED"
            level = 'WARNING'
        elif ev_type in ('ACTIVITY_RESUMED', 'ACTIVE_RESUMED'):
            action = f"{prefix}_ACTIVITY_RESUMED"
            level = 'AUDIT'
        else:
            action = f"{prefix}_PROGRESS_SYNC"
            level = 'AUDIT'

        parts = [f"[{paper_title}] Attempt #{attempt_id}"]
        if details_msg:
            parts.append(details_msg)
        if idle_secs is not None:
            parts.append(f"Idle Duration: {idle_secs}s")
        if offline_secs is not None:
            parts.append(f"Offline Duration: {offline_secs}s")
        if ev_answered is not None:
            parts.append(f"Answered Qs: {ev_answered}")
        if client_ts:
            parts.append(f"Client Time: {client_ts}")

        log_system_event(user, action, level=level, details=" | ".join(parts))
        logged += 1
    return logged


def auto_finalize_expired_attempts(exam=None, test=None, student=None):
    """
    Centralized auto-finalizer:
    Ensures exam and test attempts do not stay 'in progress' after test ends.
    If not manually submitted, auto-submits with detailed audit log once the 3-minute grace period elapses.
    Exams appear UNGRADED until lecturers and authorised users review and grade.
    """
    now = timezone.now()
    grace_window = timezone.timedelta(minutes=3)

    # 1. Finalize Expired Exam Attempts
    exam_attempts_qs = ExamAttempt.objects.filter(completed_at__isnull=True).select_related('exam', 'student')
    if exam:
        exam_attempts_qs = exam_attempts_qs.filter(exam=exam)
    if student:
        exam_attempts_qs = exam_attempts_qs.filter(student=student)

    for att in exam_attempts_qs:
        e = att.exam
        if not e:
            continue
        effective_stop = None
        if att.started_at and e.duration_minutes:
            effective_stop = att.started_at + timezone.timedelta(minutes=e.duration_minutes)
        if e.due_date:
            effective_stop = min(effective_stop, e.due_date) if effective_stop else e.due_date

        if effective_stop and now >= (effective_stop + grace_window):
            exam_questions = e.questions.all()
            earned_pts = 0.0
            answers = att.answers or {}
            for q in exam_questions:
                q_pts = float(q.points or 0.0)
                if q.question_type == 'mcq':
                    ans = answers.get(str(q.id))
                    ans_str = (ans.get('text', '') if isinstance(ans, dict) else str(ans or '')).strip().upper()
                    if ans is not None and q.correct_option and ans_str == str(q.correct_option).strip().upper():
                        earned_pts += q_pts
            att.score = round(earned_pts, 2)
            # Ungraded until confirmed by lecturer/authorized staff
            att.is_graded = False
            att.passed = False
            att.completed_at = effective_stop
            att.is_late = True
            att.submission_type = 'system'
            att.auto_submitted_reason = 'Auto-finalized: 3-minute grace period elapsed after examination stop time'
            att.save(update_fields=['score', 'is_graded', 'passed', 'completed_at', 'is_late', 'submission_type', 'auto_submitted_reason'])

            log_system_event(
                att.student,
                "EXAM_AUTO_SUBMIT_GRACE_PERIOD_EXPIRED",
                level="AUDIT",
                details=f"Exam '{e.title}' auto-submitted for student {att.student.username}. 3-minute post-exam grace period elapsed."
            )

    # 2. Finalize Expired Test Attempts
    test_attempts_qs = TestAttempt.objects.filter(completed_at__isnull=True).select_related('test', 'student')
    if test:
        test_attempts_qs = test_attempts_qs.filter(test=test)
    if student:
        test_attempts_qs = test_attempts_qs.filter(student=student)

    for att in test_attempts_qs:
        t = att.test
        if not t:
            continue
        effective_stop = None
        if att.started_at and t.duration_minutes:
            effective_stop = att.started_at + timezone.timedelta(minutes=t.duration_minutes)
        if t.due_date:
            effective_stop = min(effective_stop, t.due_date) if effective_stop else t.due_date

        if effective_stop and now >= (effective_stop + grace_window):
            test_questions = t.questions.all()
            total_pts = sum(q.points for q in test_questions)
            earned = 0.0
            answers = att.answers or {}
            for q in test_questions:
                ans = answers.get(str(q.id))
                if ans is not None:
                    ans_val = ans.get('text', '') if isinstance(ans, dict) else str(ans)
                    if q.question_type == 'short':
                        if ans_val.strip().lower() == str(q.correct_answer or '').strip().lower():
                            earned += q.points
                    else:
                        if ans_val.strip().upper() == str(q.correct_answer or '').strip().upper():
                            earned += q.points
            score_pct = (earned / total_pts * 100.0) if total_pts > 0 else 0.0
            att.score = round(score_pct, 2)
            att.passed = bool(score_pct >= t.pass_percentage)
            att.completed_at = effective_stop
            att.is_late = True
            att.submission_type = 'system'
            att.auto_submitted_reason = 'Auto-finalized: 3-minute grace period elapsed after test stop time'
            att.save(update_fields=['score', 'passed', 'completed_at', 'is_late', 'submission_type', 'auto_submitted_reason'])

            log_system_event(
                att.student,
                "TEST_AUTO_SUBMIT_GRACE_PERIOD_EXPIRED",
                level="AUDIT",
                details=f"Continuous test '{t.title}' auto-submitted for student {att.student.username}. 3-minute post-test grace period elapsed."
            )


# 8. Exam Attempt ViewSet
class ExamAttemptViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = ExamAttemptSerializer

    def get_queryset(self):
        user = self.request.user
        qs = ExamAttempt.objects.all().order_by('-started_at')
        if not user or not user.is_authenticated:
            return qs.none()
        # Automatically prune snapshots past the configured retention window
        cleanup_expired_proctor_snapshots()
        if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            qs = qs.filter(
                models.Q(exam__course__faculty__in=assigned_facs) |
                models.Q(exam__course_unit__course__faculty__in=assigned_facs) |
                models.Q(exam__additional_courses__faculty__in=assigned_facs) |
                models.Q(exam__additional_course_units__course__faculty__in=assigned_facs) |
                models.Q(student__faculty__in=assigned_facs)
            ).distinct()
        elif user.role == 'student':
            qs = qs.filter(student=user)
        elif user.role == 'lecturer':
            qs = qs.filter(
                models.Q(exam__lecturer=user) |
                models.Q(exam__timetables__lecturer=user) |
                models.Q(exam__timetables__invigilator=user)
            ).distinct()

        unit_id = self.request.query_params.get('course_unit') or self.request.query_params.get('unit')
        lecturer_id = self.request.query_params.get('lecturer')
        exam_id = self.request.query_params.get('exam')
        course_param = self.request.query_params.get('courses') or self.request.query_params.get('course') or self.request.query_params.get('course_id')
        faculty_param = self.request.query_params.get('faculties') or self.request.query_params.get('faculty')
        academic_year = self.request.query_params.get('academic_years') or self.request.query_params.get('academic_year')
        status_param = self.request.query_params.get('status')

        if unit_id and str(unit_id).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            u_str = str(unit_id).strip()
            if u_str.isdigit():
                qs = qs.filter(exam__course_unit_id=int(u_str))
            else:
                qs = qs.filter(models.Q(exam__course_unit__code__iexact=u_str) | models.Q(exam__course_unit__name__icontains=u_str))
        if lecturer_id:
            qs = qs.filter(exam__lecturer_id=lecturer_id)
        if exam_id:
            qs = qs.filter(exam_id=exam_id)
        if course_param and str(course_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            c_items = [x.strip() for x in str(course_param).split(',') if x.strip()]
            c_q = models.Q()
            for item in c_items:
                if item.isdigit():
                    cid = int(item)
                    c_q |= models.Q(exam__course_id=cid) | models.Q(exam__additional_courses__id=cid)
                else:
                    c_q |= models.Q(exam__course__code__iexact=item) | models.Q(exam__additional_courses__code__iexact=item)
            qs = qs.filter(c_q)
        if faculty_param and str(faculty_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            f_items = [x.strip() for x in str(faculty_param).split(',') if x.strip()]
            f_q = models.Q()
            for item in f_items:
                if item.isdigit():
                    fid = int(item)
                    f_q |= models.Q(exam__course__faculty_id=fid) | models.Q(student__faculty_id=fid)
                else:
                    f_q |= models.Q(exam__course__faculty__code__iexact=item) | models.Q(student__faculty__code__iexact=item)
            qs = qs.filter(f_q)
        if academic_year and str(academic_year).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            ay_items = [x.strip() for x in str(academic_year).split(',') if x.strip()]
            qs = qs.filter(models.Q(exam__academic_year__in=ay_items) | models.Q(student__academic_year__in=ay_items))
        if status_param and str(status_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            st = str(status_param).strip().lower()
            if st == 'passed':
                qs = qs.filter(is_graded=True, passed=True)
            elif st == 'failed':
                qs = qs.filter(is_graded=True, passed=False)
            elif st == 'ungraded':
                qs = qs.filter(is_graded=False, completed_at__isnull=False)
            elif st == 'completed':
                qs = qs.filter(completed_at__isnull=False)
            elif st == 'in_progress':
                qs = qs.filter(completed_at__isnull=True)

        # Auto-finalize unsubmitted attempts where the assessment and 3-minute grace period have ended
        auto_finalize_expired_attempts(student=user if user.role == 'student' else None)

        return qs.select_related(
            'student', 'student__faculty',
            'exam', 'exam__course', 'exam__course__faculty', 'exam__course_unit', 'exam__lecturer'
        ).prefetch_related(
            'exam__additional_courses', 'exam__additional_course_units'
        )

    @action(detail=True, methods=['post'], url_path='save-progress', permission_classes=[permissions.IsAuthenticated, IsStudent])
    def save_progress(self, request, pk=None):
        attempt = self.get_object()
        if attempt.student != request.user:
            return Response({'detail': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
        if attempt.completed_at:
            return Response({'detail': 'Attempt already completed.'}, status=status.HTTP_400_BAD_REQUEST)

        answers = request.data.get('answers')
        tab_switches = request.data.get('tab_switches')
        telemetry_events = request.data.get('telemetry_events') or []

        update_fields = []
        if isinstance(answers, dict):
            merged = _merge_attempt_answers(attempt.answers, answers)
            attempt.answers = merged
            update_fields.append('answers')

        if isinstance(tab_switches, int) and tab_switches >= attempt.tab_switches_count:
            attempt.tab_switches_count = tab_switches
            update_fields.append('tab_switches_count')

        if update_fields:
            attempt.save(update_fields=update_fields)

        answered_count = len([k for k, v in (attempt.answers or {}).items() if not str(k).endswith('_graph') and v not in (None, '', {})])
        if telemetry_events:
            _log_assessment_telemetry_events(
                user=request.user,
                assessment_type='exam',
                paper_title=attempt.exam.title if attempt.exam else 'Exam',
                attempt_id=attempt.id,
                events=telemetry_events,
                answered_count=answered_count,
            )

        return Response({
            'status': 'progress_saved',
            'answered_count': answered_count,
            'saved_at': timezone.now().isoformat(),
            'saved_at_eat': timezone.localtime(timezone.now()).strftime('%Y-%m-%d %H:%M:%S EAT'),
            'answers': attempt.answers or {},
        })

    @action(detail=False, methods=['get'], url_path='export_csv', permission_classes=[permissions.AllowAny])
    def export_csv(self, request):
        authenticate_token_param(request)
        allowed_roles = ['admin', 'platform_coordinator', 'lecturer', 'dean', 'dvc', 'vc', 'registrar', 'faculty_admin', 'faculty_secretary']
        if not request.user or not request.user.is_authenticated or (request.user.role not in allowed_roles and not request.user.is_superuser):
            return Response({'detail': 'Authentication credentials were not provided or unauthorized.'}, status=status.HTTP_401_UNAUTHORIZED)

        attempts = self.get_queryset().filter(completed_at__isnull=False)
        headers, rows = _build_exam_results_export_rows(attempts)
        response = HttpResponse(content_type='text/csv; charset=utf-8')
        stamp = timezone.localtime(timezone.now()).strftime('%Y%m%d_%H%M')
        response['Content-Disposition'] = f'attachment; filename="Exam_Results_Export_{stamp}.csv"'
        writer = csv.writer(response)
        writer.writerow(headers)
        for r in rows:
            writer.writerow(r)
        return response

    @action(detail=False, methods=['get'], url_path='export_excel', permission_classes=[permissions.AllowAny])
    def export_excel(self, request):
        authenticate_token_param(request)
        allowed_roles = ['admin', 'platform_coordinator', 'lecturer', 'dean', 'dvc', 'vc', 'registrar', 'faculty_admin', 'faculty_secretary']
        if not request.user or not request.user.is_authenticated or (request.user.role not in allowed_roles and not request.user.is_superuser):
            return Response({'detail': 'Authentication credentials were not provided or unauthorized.'}, status=status.HTTP_401_UNAUTHORIZED)

        attempts = self.get_queryset().filter(completed_at__isnull=False)
        headers, rows = _build_exam_results_export_rows(attempts)
        stamp = timezone.localtime(timezone.now()).strftime('%Y%m%d_%H%M')
        return _build_excel_http_response(
            headers=headers,
            rows=rows,
            filename=f"Exam_Results_Export_{stamp}.xlsx",
            sheet_title="Exam Results"
        )

    @action(detail=True, methods=['post'], url_path='allow-reattempt', permission_classes=[permissions.IsAuthenticated])
    def allow_reattempt(self, request, pk=None):
        """
        Allows system administrators (admin, platform_coordinator, superuser) to grant a candidate
        reattempt on an examination in case of false submission, while assessment time is still active.
        """
        user = request.user
        if user.role not in ['admin', 'platform_coordinator'] and not user.is_superuser:
            return Response(
                {'detail': 'Permission Denied: Only system administrators can allow examination reattempts.'},
                status=status.HTTP_403_FORBIDDEN
            )

        attempt = self.get_object()
        exam = attempt.exam
        now = timezone.now()

        # Check if assessment time is still active or going on
        grace_window = timezone.timedelta(minutes=3)
        is_active = True
        reason = ""

        if exam.due_date and now > (exam.due_date + grace_window):
            is_active = False
            reason = f"The exam due date ({timezone.localtime(exam.due_date).strftime('%Y-%m-%d %H:%M')} EAT) has passed."
        elif exam.scheduled_start and exam.duration_minutes:
            exam_cutoff = exam.scheduled_start + timezone.timedelta(minutes=exam.duration_minutes + 3)
            if now > exam_cutoff:
                is_active = False
                reason = f"The scheduled exam period ended at {timezone.localtime(exam_cutoff).strftime('%Y-%m-%d %H:%M')} EAT."

        force = bool(request.data.get('force', False))
        if not is_active and not force:
            return Response(
                {'detail': f"Assessment time is no longer active. {reason} System admins can only allow reattempts while assessment time is active."},
                status=status.HTTP_400_BAD_REQUEST
            )

        additional_minutes = int(request.data.get('additional_minutes', 0) or 0)
        reset_answers = bool(request.data.get('reset_answers', False))

        if attempt.completed_at and now > attempt.completed_at:
            locked_duration = now - attempt.completed_at
            if attempt.started_at:
                attempt.started_at = attempt.started_at + locked_duration

        if additional_minutes > 0:
            if attempt.started_at:
                attempt.started_at = attempt.started_at + timezone.timedelta(minutes=additional_minutes)

        if reset_answers:
            attempt.answers = {}

        attempt.completed_at = None
        attempt.auto_submitted_reason = None
        attempt.submission_type = 'manual'
        attempt.tab_switches_count = 0
        attempt.is_graded = False
        attempt.passed = False
        attempt.save()

        log_system_event(
            user,
            "EXAM_ATTEMPT_REOPENED_FOR_REATTEMPT",
            level="AUDIT",
            details=f"System Admin {user.username} allowed student {attempt.student.username} to reattempt exam '{exam.title}' (Attempt ID: {attempt.id}) due to false submission. Progress restored, assessment reopened."
        )

        return Response({
            'detail': f"Reattempt successfully granted for candidate {attempt.student.username}. The attempt has been reopened and the student can resume their examination.",
            'attempt': ExamAttemptSerializer(attempt, context={'request': request}).data
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='submit', permission_classes=[permissions.IsAuthenticated, IsStudent])
    def submit_exam(self, request, pk=None):
        attempt = self.get_object()
        if attempt.student != request.user:
            return Response({'detail': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        now = timezone.now()
        exam = attempt.exam

        # Check if attempt was completed. If it was auto-finalized by system due-date background task within last 15 mins,
        # allow accepting student's real answers payload and updating progress/autograding!
        if attempt.completed_at:
            is_system_autofinalized = (
                attempt.submission_type == 'system' and
                'Auto-finalized' in (attempt.auto_submitted_reason or '') and
                (now - attempt.completed_at) < timezone.timedelta(minutes=15)
            )
            if not is_system_autofinalized:
                return Response({'detail': 'Attempt already completed.'}, status=status.HTTP_400_BAD_REQUEST)

        answers = request.data.get('answers', {})
        tab_switches = request.data.get('tab_switches', 0)
        auto_submitted_reason = (request.data.get('auto_submitted_reason') or '').strip() or None
        late_submission_reason = (request.data.get('late_submission_reason') or request.data.get('late_comment') or request.data.get('comment') or '').strip()
        sub_type_param = (request.data.get('submission_type') or '').strip().lower()
        is_manual_click = request.data.get('is_manual_click')

        # Sanitize legacy strings: "Student Submitted" or "Manual" is NOT an auto-submission reason!
        if auto_submitted_reason and auto_submitted_reason.lower() in ['student submitted', 'student submitted manually', 'manual']:
            auto_submitted_reason = None

        # Determine submission type strictly: No attempt is manual unless the student clicked submit!
        is_explicit_manual = bool(is_manual_click is True or (sub_type_param == 'manual' and not auto_submitted_reason))
        if is_explicit_manual:
            submission_type = 'manual'
            auto_submitted_reason = None
        else:
            if sub_type_param == 'security logs' or (auto_submitted_reason and any(k in auto_submitted_reason.lower() for k in ['tab switch', 'security', 'lockdown', 'blur'])):
                submission_type = 'security logs'
            else:
                submission_type = 'system'
            if not auto_submitted_reason:
                auto_submitted_reason = 'Duration Timeout: Examination duration has expired.'

        # Hard Due Date Cutoff (system auto-submissions & security lockdown submissions are always accepted & autograded)
        grace_window = timezone.timedelta(minutes=3)
        is_auto_or_system = (submission_type in ['system', 'security logs'])
        if not is_auto_or_system and exam.due_date and now > (exam.due_date + grace_window):
            return Response({'detail': 'Exam Access Denied: The 3-minute grace period following the exam deadline (due date) has expired. Submissions are closed.'}, status=status.HTTP_400_BAD_REQUEST)

        is_late = attempt.is_late
        if exam.due_date and now > exam.due_date:
            is_late = True

        allotted_stop = attempt.started_at + timezone.timedelta(minutes=exam.duration_minutes)
        scheduled_stop = (exam.scheduled_start + timezone.timedelta(minutes=exam.duration_minutes)) if exam.scheduled_start else None

        if now > (allotted_stop + grace_window):
            is_late = True
        elif now > allotted_stop or (scheduled_stop and now > scheduled_stop):
            is_late = True

        # Merge student answers non-destructively with any previously saved in attempt.answers
        merged_answers = _merge_attempt_answers(attempt.answers, answers)

        exam_questions = attempt.exam.questions.all()
        earned_pts = 0.0

        for q in exam_questions:
            q_pts = float(q.points or 0.0)
            if q.question_type == 'mcq':
                student_choice = merged_answers.get(str(q.id))
                if student_choice is not None:
                    choice_str = (student_choice.get('text', '') if isinstance(student_choice, dict) else str(student_choice)).strip().upper()
                    if q.correct_option and choice_str == str(q.correct_option).strip().upper():
                        earned_pts += q_pts

        attempt.answers = merged_answers
        # Cumulative autograded points draft; final score adds all awarded points upon grading
        attempt.score = round(earned_pts, 2)
        # Exams appear UNGRADED on submission until lecturers and authorised users grade/confirm the submission
        attempt.is_graded = False
        attempt.passed = False
        attempt.tab_switches_count = max(attempt.tab_switches_count, tab_switches)
        attempt.auto_submitted_reason = auto_submitted_reason
        attempt.submission_type = submission_type
        attempt.completed_at = now
        attempt.is_late = is_late
        if late_submission_reason:
            attempt.late_submission_reason = late_submission_reason
        elif is_late and not attempt.late_submission_reason:
            if is_explicit_manual:
                attempt.late_submission_reason = 'Manual submission completed during post-deadline grace period.'
            else:
                attempt.late_submission_reason = auto_submitted_reason or 'Auto-submitted after scheduled stop time.'
        attempt.save()

        action_name = f"EXAM_SUBMISSION_{submission_type.upper().replace(' ', '_')}"
        stu_name = request.user.get_full_name() or request.user.username
        stu_reg = request.user.reg_number or request.user.registration_number or 'N/A'
        lec_name = (attempt.exam.lecturer.get_full_name() or attempt.exam.lecturer.username) if attempt.exam.lecturer else 'N/A'
        start_eat = attempt.started_at.strftime('%Y-%m-%d %H:%M:%S EAT') if attempt.started_at else 'N/A'
        sub_eat = now.strftime('%Y-%m-%d %H:%M:%S EAT')
        log_details = (
            f"Exam Submission [{attempt.get_submission_type_display_safe()}]: {attempt.exam.title} ({attempt.exam.course.code}) | "
            f"Student: {stu_name} (Reg: {stu_reg}) | "
            f"Year: {request.user.year_of_study} | Sem: {request.user.semester} | "
            f"Lecturer: {lec_name} | "
            f"Start Time: {start_eat} | "
            f"Submission Time: {sub_eat} | "
            f"Submission Type: {attempt.get_submission_type_display_safe()} | "
            f"Score: {attempt.score}% | Late: {attempt.is_late} | Tab Switches: {tab_switches}"
        )
        if auto_submitted_reason:
            log_details += f" | Reason: {auto_submitted_reason}"
        log_system_event(request.user, action_name, level="AUDIT", details=log_details)

        if attempt.exam and attempt.exam.lecturer:
            create_notification(
                recipient=attempt.exam.lecturer,
                sender=request.user,
                title=f"📝 New Exam Submission: {attempt.exam.title}",
                message=f"Student {stu_name} ({stu_reg}) submitted their final examination paper for {getattr(attempt.exam.course_unit, 'code', '') or getattr(attempt.exam.course, 'code', '')}.",
                notification_type='submission',
                action_url=f"/dashboard/exams/{attempt.exam.id}/results/",
                metadata={'exam_id': attempt.exam.id, 'attempt_id': attempt.id, 'student_id': request.user.id}
            )

        return Response(ExamAttemptSerializer(attempt, context={'request': request}).data)

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def results(self, request, pk=None):
        attempt = self.get_object()
        user = request.user

        if user.role == 'student' and attempt.student != user:
            return Response({'detail': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        if user.role == 'student' and not attempt.exam.is_results_released:
            return Response({
                'is_results_released': False,
                'detail': f"Examination results for '{attempt.exam.title}' are currently withheld by the Academic Registrar / Lecturer. Official scorecards will be visible here once released.",
                'attempt': ExamAttemptSerializer(attempt, context={'request': request}).data,
                'questions': []
            }, status=status.HTTP_200_OK)

        questions = attempt.exam.questions.all().order_by('section', 'order_index', 'id')
        q_serializer = QuestionLecturerSerializer(questions, many=True)

        return Response({
            'is_results_released': True,
            'attempt': ExamAttemptSerializer(attempt, context={'request': request}).data,
            'questions': q_serializer.data
        })

    @action(detail=True, methods=['post'], url_path='grade_structured', permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator | IsDean | IsFacultyAdmin])
    def grade_structured(self, request, pk=None):
        attempt = self.get_object()
        user = request.user
        if user.role == 'lecturer':
            assigned_cids = user.assigned_courses.values_list('id', flat=True)
            is_owner = (attempt.exam.lecturer == user)
            is_assigned = (attempt.exam.course_id in assigned_cids) or (attempt.exam.course_unit and attempt.exam.course_unit.lecturers.filter(id=user.id).exists())
            if not (is_owner or is_assigned):
                return Response({'detail': 'Permission Denied: You can only grade exams you created or are assigned to.'}, status=status.HTTP_403_FORBIDDEN)

        grades_data = request.data.get('grades', {})
        feedback = request.data.get('feedback', None)

        # Allow lecturer / authorized staff to optionally adjust exam max_score / weight / pass_mark
        # right during grading or grading review (including for past/ended exams without altering dates!)
        exam_obj = getattr(attempt, 'exam', None)
        exam_scoring_fields = []
        if exam_obj and 'exam_max_score' in request.data:
            raw_ms = request.data.get('exam_max_score')
            if raw_ms in (None, '', 'null', 'None'):
                exam_obj.max_score = None
                exam_scoring_fields.append('max_score')
            else:
                try:
                    ms_val = float(raw_ms)
                    if ms_val > 0:
                        exam_obj.max_score = round(ms_val, 2)
                        exam_scoring_fields.append('max_score')
                except (ValueError, TypeError):
                    pass
        if exam_obj and 'exam_weight_percentage' in request.data and request.data.get('exam_weight_percentage') not in (None, ''):
            try:
                ew_val = min(max(0.0, float(request.data.get('exam_weight_percentage'))), 100.0)
                exam_obj.exam_weight_percentage = round(ew_val, 2)
                exam_obj.coursework_weight_percentage = round(100.0 - exam_obj.exam_weight_percentage, 2)
                exam_scoring_fields.extend(['exam_weight_percentage', 'coursework_weight_percentage'])
            except (ValueError, TypeError):
                pass
        if exam_scoring_fields:
            exam_obj.save(update_fields=list(dict.fromkeys(exam_scoring_fields)))
            _recalculate_exam_attempts_for_scoring(exam_obj)

        current_grades = dict(attempt.structured_grades or {})
        if isinstance(grades_data, dict):
            for k, v in grades_data.items():
                current_grades[str(k)] = v
        if feedback is not None:
            current_grades['general_feedback'] = str(feedback)

        attempt.structured_grades = current_grades
        if hasattr(attempt, '_cached_points_breakdown_exam'):
            delattr(attempt, '_cached_points_breakdown_exam')

        from .serializers import _compute_attempt_points_breakdown
        breakdown = _compute_attempt_points_breakdown(attempt, assessment_type='exam')
        earned_pts = breakdown['earned_points']
        eff_max = breakdown['effective_max_score']
        pct_score = breakdown['computed_score_percentage']
        final_score = breakdown['final_score']
        excluded_count = len(breakdown.get('excluded_question_ids') or [])

        # When exam.max_score is configured (e.g. out of 50/60/100), final_score is percentage against max_score;
        # when max_score is unset on legacy exams, cumulative earned_points is stored directly.
        attempt.score = final_score
        pass_mark = float(attempt.exam.pass_mark) if (attempt.exam and attempt.exam.pass_mark is not None) else 0.0
        attempt.passed = bool(final_score >= pass_mark)
        attempt.is_graded = True
        attempt.save(update_fields=['score', 'structured_grades', 'is_graded', 'passed'])

        log_system_event(
            user,
            "EXAM_STRUCTURED_GRADING",
            level="AUDIT",
            details=(
                f"Graded exam submission for student {attempt.student.username} ({attempt.student.get_full_name()}) "
                f"on exam '{attempt.exam.title}'. Considered Points: {earned_pts}/{eff_max} ({pct_score}%) | "
                f"Excluded Optional Qs: {excluded_count} | Weight: {breakdown['exam_weight_percentage']}% "
                f"(Contribution: {breakdown['weighted_contribution']}%) | Final Score: {final_score} | "
                f"Pass Mark: {pass_mark} | Outcome: {'PASSED' if attempt.passed else 'FAILED'}"
            )
        )
        return Response(ExamAttemptSerializer(attempt, context={'request': request}).data)

    @action(detail=True, methods=['post'], url_path='confirm_grade', permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator | IsDean | IsFacultyAdmin])
    def confirm_grade(self, request, pk=None):
        attempt = self.get_object()
        user = request.user
        if user.role == 'lecturer':
            assigned_cids = user.assigned_courses.values_list('id', flat=True)
            is_owner = (attempt.exam.lecturer == user)
            is_assigned = (attempt.exam.course_id in assigned_cids) or (attempt.exam.course_unit and attempt.exam.course_unit.lecturers.filter(id=user.id).exists())
            if not (is_owner or is_assigned):
                return Response({'detail': 'Permission Denied: You can only grade exams you created or are assigned to.'}, status=status.HTTP_403_FORBIDDEN)

        custom_score = request.data.get('score')
        if custom_score is not None and custom_score != '':
            try:
                attempt.score = round(float(custom_score), 2)
            except (ValueError, TypeError):
                pass
        else:
            from .serializers import _compute_attempt_points_breakdown
            breakdown = _compute_attempt_points_breakdown(attempt, assessment_type='exam')
            attempt.score = breakdown['final_score']

        pass_mark = float(attempt.exam.pass_mark) if (attempt.exam and attempt.exam.pass_mark is not None) else 0.0
        attempt.passed = bool(float(attempt.score or 0.0) >= pass_mark)
        attempt.is_graded = True
        attempt.save(update_fields=['score', 'passed', 'is_graded'])

        log_system_event(
            user,
            "EXAM_GRADE_CONFIRMED",
            level="AUDIT",
            details=f"Grade confirmed for student {attempt.student.username} ({attempt.student.get_full_name()}) on exam '{attempt.exam.title}'. Final score: {attempt.score} (Pass Mark: {pass_mark}), Status: {'PASSED' if attempt.passed else 'FAILED'}"
        )
        return Response(ExamAttemptSerializer(attempt, context={'request': request}).data)

# 9. Test ViewSet
class TestViewSet(viewsets.ModelViewSet):
    serializer_class = TestSerializer

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return Test.objects.none()

        acad_param = self.request.query_params.get('academic_year') or self.request.query_params.get('acad')
        sem_param = self.request.query_params.get('semester') or self.request.query_params.get('sem')
        status_param = self.request.query_params.get('status')

        if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            if not assigned_facs.exists():
                return Test.objects.none()
            qs = Test.objects.filter(
                models.Q(course__faculty__in=assigned_facs) |
                models.Q(course_unit__course__faculty__in=assigned_facs) |
                models.Q(additional_courses__faculty__in=assigned_facs) |
                models.Q(additional_course_units__course__faculty__in=assigned_facs)
            ).distinct().order_by('-created_at')
        elif user.role == 'student':
            student_courses = get_user_scoped_courses(user)
            student_year = getattr(user, 'year_of_study', 1) or 1
            student_sem = getattr(user, 'semester', 1) or 1
            student_acad = getattr(user, 'academic_year', '2026/2027') or '2026/2027'

            qs = Test.objects.filter(is_published=True)

            course_match = (
                models.Q(course__in=student_courses) |
                models.Q(course_unit__course__in=student_courses) |
                models.Q(additional_courses__in=student_courses) |
                models.Q(additional_course_units__course__in=student_courses)
            )

            year_match = (
                models.Q(year_of_study=student_year) | models.Q(year_of_study=0) |
                models.Q(course_unit__year_of_study=student_year) |
                models.Q(additional_course_units__year_of_study=student_year)
            )
            sem_match = (
                models.Q(semester=student_sem) | models.Q(semester=0) |
                models.Q(course_unit__semester=student_sem) |
                models.Q(additional_course_units__semester=student_sem)
            )
            acad_match = (
                models.Q(academic_year__iexact=student_acad) |
                models.Q(academic_year__isnull=True) |
                models.Q(academic_year__iexact='All') |
                models.Q(academic_year='')
            )

            qs = qs.filter(
                (course_match & year_match & sem_match & acad_match & models.Q(is_special=False)) |
                models.Q(special_students=user)
            ).distinct().order_by('-created_at')
        elif user.role == 'lecturer':
            assigned_facs = get_user_assigned_faculties(user)
            if not assigned_facs.exists():
                return Test.objects.none()

            assigned_course_ids = set(user.assigned_courses.filter(faculty__in=assigned_facs).values_list('id', flat=True))
            assigned_units = CourseUnit.objects.filter(lecturers=user, course__faculty__in=assigned_facs)
            assigned_courses_from_units = set(Course.objects.filter(units__in=assigned_units, faculty__in=assigned_facs).values_list('id', flat=True))
            all_assigned_course_ids = assigned_course_ids | assigned_courses_from_units

            if not all_assigned_course_ids and not assigned_units.exists():
                return Test.objects.none()

            faculty_match = (
                models.Q(course__faculty__in=assigned_facs) |
                models.Q(course_unit__course__faculty__in=assigned_facs) |
                models.Q(additional_courses__faculty__in=assigned_facs) |
                models.Q(additional_course_units__course__faculty__in=assigned_facs)
            )

            course_scope = (
                models.Q(course__id__in=all_assigned_course_ids) |
                models.Q(course_unit__in=assigned_units) |
                models.Q(additional_courses__id__in=all_assigned_course_ids) |
                models.Q(additional_course_units__in=assigned_units)
            )

            qs = Test.objects.filter(faculty_match & course_scope).filter(
                models.Q(lecturer=user) |
                models.Q(course_unit__lecturers=user) |
                models.Q(additional_course_units__lecturers=user) |
                models.Q(course__id__in=all_assigned_course_ids) |
                models.Q(additional_courses__id__in=all_assigned_course_ids)
            ).distinct().order_by('-created_at')
        elif user.role in ['vc', 'dvc', 'registrar', 'academic_registrar', 'rector', 'admin', 'platform_coordinator']:
            qs = Test.objects.all().order_by('-created_at')
        elif user.is_superuser:
            qs = Test.objects.all().order_by('-created_at')
        else:
            return Test.objects.none()

        acad_param = self.request.query_params.get('academic_years') or self.request.query_params.get('academic_year') or self.request.query_params.get('acad')
        if acad_param and str(acad_param).strip() and str(acad_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            ay_clean = str(acad_param).strip()
            if ',' in ay_clean:
                ay_list = [x.strip() for x in ay_clean.split(',') if x.strip()]
                qs = qs.filter(models.Q(academic_year__in=ay_list) | models.Q(academic_year='All') | models.Q(academic_year__isnull=True))
            else:
                qs = qs.filter(models.Q(academic_year__iexact=ay_clean) | models.Q(academic_year='All') | models.Q(academic_year__isnull=True))
        if sem_param and sem_param not in ['All', 'ALL']:
            try:
                s_int = int(sem_param)
                qs = qs.filter(models.Q(semester=s_int) | models.Q(semester=0))
            except (ValueError, TypeError):
                pass

        if status_param and str(status_param).strip() and str(status_param).strip() != 'All':
            s_clean = str(status_param).strip().lower()
            now = timezone.now()
            if s_clean in ['in progress', 'inprogress', 'active']:
                qs = qs.filter(
                    models.Q(scheduled_start__lte=now) | models.Q(scheduled_start__isnull=True),
                    models.Q(due_date__gte=now) | models.Q(due_date__isnull=True)
                )
            elif s_clean in ['ended', 'completed', 'past']:
                qs = qs.filter(due_date__lt=now)
            elif s_clean in ['scheduled', 'upcoming']:
                qs = qs.filter(scheduled_start__gt=now)
            elif s_clean in ['pending_approval', 'pending approval', 'pending_dean', 'pending dean', 'pending']:
                qs = qs.filter(is_published=True, is_approved_by_dean=False)

        course_param = self.request.query_params.get('courses') or self.request.query_params.get('course') or self.request.query_params.get('course_id')
        if course_param and str(course_param).strip() and str(course_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            c_items = [x.strip() for x in str(course_param).split(',') if x.strip()]
            c_q = models.Q()
            for item in c_items:
                if item.isdigit():
                    c_id = int(item)
                    c_q |= (
                        models.Q(course_id=c_id) |
                        models.Q(course_unit__course_id=c_id) |
                        models.Q(additional_courses__id=c_id) |
                        models.Q(additional_course_units__course_id=c_id)
                    )
                else:
                    c_q |= (
                        models.Q(course__code__iexact=item) |
                        models.Q(course_unit__course__code__iexact=item) |
                        models.Q(additional_courses__code__iexact=item) |
                        models.Q(additional_course_units__course__code__iexact=item)
                    )
            qs = qs.filter(c_q)

        faculty_param = self.request.query_params.get('faculties') or self.request.query_params.get('faculty')
        if faculty_param and str(faculty_param).strip() and str(faculty_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            f_items = [x.strip() for x in str(faculty_param).split(',') if x.strip()]
            f_q = models.Q()
            for item in f_items:
                if item.isdigit():
                    f_id = int(item)
                    f_q |= (
                        models.Q(course__faculty_id=f_id) |
                        models.Q(course_unit__course__faculty_id=f_id) |
                        models.Q(additional_courses__faculty_id=f_id) |
                        models.Q(additional_course_units__course__faculty_id=f_id)
                    )
                else:
                    f_q |= (
                        models.Q(course__faculty__code__iexact=item) |
                        models.Q(course_unit__course__faculty__code__iexact=item) |
                        models.Q(additional_courses__faculty__code__iexact=item) |
                        models.Q(additional_course_units__course__faculty__code__iexact=item)
                    )
            qs = qs.filter(f_q)

        course_unit_param = self.request.query_params.get('course_unit') or self.request.query_params.get('unit')
        if course_unit_param and str(course_unit_param).strip() and str(course_unit_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            cu_clean = str(course_unit_param).strip()
            if cu_clean.isdigit():
                c_uid = int(cu_clean)
                qs = qs.filter(models.Q(course_unit_id=c_uid) | models.Q(additional_course_units__id=c_uid))
            else:
                qs = qs.filter(models.Q(course_unit__code__iexact=cu_clean) | models.Q(course_unit__name__icontains=cu_clean) | models.Q(additional_course_units__code__iexact=cu_clean))

        category_param = self.request.query_params.get('category')
        if category_param and str(category_param).strip() and str(category_param).strip() != 'All':
            qs = qs.filter(category__iexact=str(category_param).strip())

        lecturer_param = self.request.query_params.get('lecturer') or self.request.query_params.get('lecturer_id')
        if lecturer_param and str(lecturer_param).strip() and str(lecturer_param).strip() != 'All':
            if str(lecturer_param).strip().isdigit():
                qs = qs.filter(lecturer_id=int(lecturer_param.strip()))
            else:
                qs = qs.filter(
                    models.Q(lecturer__username__iexact=str(lecturer_param).strip()) |
                    models.Q(lecturer__first_name__icontains=str(lecturer_param).strip()) |
                    models.Q(lecturer__last_name__icontains=str(lecturer_param).strip())
                )

        search_param = self.request.query_params.get('search')
        if search_param and str(search_param).strip():
            s_val = str(search_param).strip()
            qs = qs.filter(
                models.Q(title__icontains=s_val) |
                models.Q(course__code__icontains=s_val) |
                models.Q(course__name__icontains=s_val) |
                models.Q(lecturer__username__icontains=s_val) |
                models.Q(lecturer__first_name__icontains=s_val) |
                models.Q(lecturer__last_name__icontains=s_val)
            )

        return qs.select_related(
            'course', 'course__faculty',
            'course_unit', 'course_unit__course', 'course_unit__course__faculty',
            'lecturer'
        ).prefetch_related(
            'additional_courses', 'additional_course_units__course', 'special_students'
        ).annotate(
            _annotated_questions_count=models.Count('questions', distinct=True),
            _annotated_attempts_count=models.Count('attempts', distinct=True)
        )

    def perform_create(self, serializer):
        user = self.request.user
        if user.role in ['faculty_admin', 'dean', 'registrar', 'dvc', 'vc']:
            raise serializers.ValidationError({"detail": "Permission Denied: Faculty Secretaries, Deans, Academic Registrars, DVC, and VC are restricted from setting tests. Only Lecturers, Platform Coordinators and System Administrators can set tests."})
        
        course_unit = serializer.validated_data.get('course_unit')
        year_of_study = serializer.validated_data.get('year_of_study', 0)
        semester = serializer.validated_data.get('semester', 0)
        scheduled_start = serializer.validated_data.get('scheduled_start')
        due_date = serializer.validated_data.get('due_date')
        now = timezone.now()
        min_allowed = now - timezone.timedelta(minutes=5)

        if scheduled_start and scheduled_start < min_allowed:
            raise serializers.ValidationError({"scheduled_start": "Test start date and time cannot be in the past. Please select the current or a future Ugandan time (EAT)."})
        if due_date and due_date < min_allowed:
            raise serializers.ValidationError({"due_date": "Test stop date and time cannot be in the past. Please select the current or a future Ugandan time (EAT)."})
        if scheduled_start and due_date and due_date <= scheduled_start:
            raise serializers.ValidationError({"due_date": "Test stop time must be strictly after the start time."})

        # Only System Admin or Platform Coordinator can set a test for All Course Units & All Years (Year 0)
        if user.role not in ['admin', 'platform_coordinator'] and year_of_study == 0 and not course_unit:
            raise serializers.ValidationError({"detail": "Permission Denied: Only System Administrators and Platform Coordinators can set tests for All Course Units & All Years (Year 0). Please select an assigned course unit and specific year of study."})
        
        if course_unit:
            if year_of_study == 0 or 'year_of_study' not in serializer.validated_data:
                serializer.validated_data['year_of_study'] = course_unit.year_of_study
            if semester == 0 or 'semester' not in serializer.validated_data:
                serializer.validated_data['semester'] = course_unit.semester
            title = serializer.validated_data.get('title', '').strip()
            if course_unit.name and not title.lower().endswith(course_unit.name.lower()) and course_unit.name.lower() not in title.lower():
                serializer.validated_data['title'] = f"{title} - {course_unit.name}"

        if user.role == 'lecturer':
            course = serializer.validated_data.get('course')
            assigned_facs = get_user_assigned_faculties(user)
            is_assigned = False
            if course_unit and course_unit.lecturers.filter(id=user.id).exists():
                is_assigned = True
            elif course and course.units.filter(lecturers=user).exists():
                is_assigned = True
            elif course_unit and course_unit.course and course_unit.course.faculty in assigned_facs:
                is_assigned = True
            elif course and course.faculty in assigned_facs:
                is_assigned = True
            elif course and user.assigned_courses.filter(id=course.id).exists():
                is_assigned = True
            elif course_unit and course_unit.course and user.assigned_courses.filter(id=course_unit.course.id).exists():
                is_assigned = True

            if not is_assigned:
                raise serializers.ValidationError({"detail": "Permission Denied: You can only set tests for course units within your assigned faculties or assigned course units."})
            
            # Validate additional course units
            add_units = serializer.validated_data.get('additional_course_units', [])
            for u in add_units:
                if not (u.lecturers.filter(id=user.id).exists() or (u.course and u.course.faculty in assigned_facs) or (u.course and user.assigned_courses.filter(id=u.course.id).exists())):
                    raise serializers.ValidationError({"additional_course_units": f"Permission Denied: Course unit {u.code} does not belong to any of your assigned faculties or courses."})

        # Save test as DRAFT upon confirmed creation until published by author
        test = serializer.save(lecturer=user, is_published=False)
        log_system_event(user, f"Test Created (Draft): {test.title} ({test.course.code})", level="INFO")

    def perform_update(self, serializer):
        user = self.request.user
        if user.role in ['faculty_admin', 'dean', 'registrar', 'dvc', 'vc']:
            raise serializers.ValidationError({"detail": "Permission Denied: Faculty Secretaries, Deans, Academic Registrars, DVC, and VC are restricted from editing tests."})
        if user.role == 'lecturer':
            if serializer.instance.lecturer != user:
                raise serializers.ValidationError({"detail": "Permission Denied: You can only update your own created tests."})
        
        scheduled_start = serializer.validated_data.get('scheduled_start')
        due_date = serializer.validated_data.get('due_date')
        now = timezone.now()
        min_allowed = now - timezone.timedelta(minutes=5)
        if 'scheduled_start' in serializer.validated_data and scheduled_start and scheduled_start < min_allowed:
            raise serializers.ValidationError({"scheduled_start": "Test start date and time cannot be set to a past time."})
        if 'due_date' in serializer.validated_data and due_date and due_date < min_allowed:
            raise serializers.ValidationError({"due_date": "Test stop date and time cannot be set to a past time."})
        if scheduled_start and due_date and due_date <= scheduled_start:
            raise serializers.ValidationError({"due_date": "Test stop time must be strictly after the start time."})

        test = serializer.save()
        log_system_event(user, f"Test Updated: {test.title} ({test.course.code})", level="INFO")

    def perform_destroy(self, instance):
        user = self.request.user
        if user.role in ['faculty_admin', 'dean', 'registrar', 'dvc', 'vc']:
            raise serializers.ValidationError({"detail": "Permission Denied: Faculty Secretaries, Deans, Academic Registrars, DVC, and VC are restricted from deleting tests."})
        if user.role == 'lecturer':
            if instance.lecturer != user:
                raise serializers.ValidationError({"detail": "Permission Denied: You can only delete your own created tests."})
        instance.delete()

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def live_students(self, request, pk=None):
        test = self.get_object()
        user = request.user

        is_staff = user.role in ['admin', 'platform_coordinator', 'dean', 'faculty_admin', 'faculty_secretary', 'registrar', 'dvc', 'vc']
        is_lecturer = user.role == 'lecturer'
        
        if not (is_staff or is_lecturer):
            return Response({'detail': 'Permission Denied: Only authorized staff and lecturers can monitor student test status.'}, status=status.HTTP_403_FORBIDDEN)
        
        if is_lecturer and not is_staff:
            is_test_owner = (
                test.lecturer_id == user.id or
                (test.course_unit and test.course_unit.lecturers.filter(id=user.id).exists()) or
                user.assigned_course_units.filter(id=test.course_unit_id).exists() or
                (test.course and user.assigned_courses.filter(id=test.course_id).exists())
            )
            if not is_test_owner:
                return Response({'detail': 'Permission Denied: You can only monitor student status and submissions for your own set or assigned tests.'}, status=status.HTTP_403_FORBIDDEN)

        courses = [test.course] + list(test.additional_courses.all())
        course_ids = [c.id for c in courses if c]

        students_qs = User.objects.filter(role='student', is_active=True).filter(
            models.Q(assigned_courses__in=course_ids) |
            models.Q(test_attempts__test=test)
        ).distinct()

        if test.year_of_study and test.year_of_study != 0:
            students_qs = students_qs.filter(models.Q(year_of_study=test.year_of_study) | models.Q(test_attempts__test=test)).distinct()

        auto_finalize_expired_attempts(test=test)
        attempts = {att.student_id: att for att in TestAttempt.objects.filter(test=test).select_related('student')}

        now = timezone.now()
        if test.scheduled_start and now < test.scheduled_start:
            test_status = 'Scheduled'
        elif test.due_date and now > test.due_date:
            test_status = 'Ended'
        else:
            test_status = 'In Progress'

        status_filter = (request.query_params.get('status') or '').strip().capitalize()
        search_filter = (request.query_params.get('search') or '').strip().lower()
        unit_filter = (request.query_params.get('course_unit') or request.query_params.get('unit') or '').strip()
        faculty_filter = (request.query_params.get('faculty') or '').strip()

        students_list = []
        counts = {'total': 0, 'started': 0, 'submitted': 0, 'pending': 0}
        by_faculty = {}
        by_course_unit = {}

        for student in students_qs:
            att = attempts.get(student.id)
            if att and att.completed_at:
                s_status = 'Submitted'
                started_at = att.started_at
                completed_at = att.completed_at
                score = att.score
                tab_switches = att.tab_switches_count
                auto_reason = att.auto_submitted_reason
                is_late = att.is_late
            elif att and not att.completed_at:
                s_status = 'Started'
                started_at = att.started_at
                completed_at = None
                score = None
                tab_switches = att.tab_switches_count
                auto_reason = None
                is_late = att.is_late
            else:
                s_status = 'Pending'
                started_at = None
                completed_at = None
                score = None
                tab_switches = 0
                auto_reason = None
                is_late = False

            counts['total'] += 1
            if s_status == 'Started':
                counts['started'] += 1
            elif s_status == 'Submitted':
                counts['submitted'] += 1
            else:
                counts['pending'] += 1

            fac = resolve_user_faculty(student)
            fac_name = fac.name if fac else (student.faculty.name if student.faculty else 'General Faculty')
            fac_code = fac.code if fac else (student.faculty.code if student.faculty else 'GEN')
            by_faculty[fac_name] = by_faculty.get(fac_name, 0) + 1

            unit_name = test.course_unit.name if test.course_unit else (test.course.name if test.course else 'Core Unit')
            by_course_unit[unit_name] = by_course_unit.get(unit_name, 0) + 1

            if status_filter and status_filter != 'All' and s_status.lower() != status_filter.lower():
                continue
            if unit_filter and unit_filter != 'All':
                if unit_filter.isdigit() and test.course_unit_id != int(unit_filter):
                    continue
                elif not unit_filter.isdigit() and unit_filter.lower() not in unit_name.lower():
                    continue
            if faculty_filter and faculty_filter != 'All':
                if faculty_filter.isdigit() and fac and fac.id != int(faculty_filter):
                    continue
                elif not faculty_filter.isdigit() and faculty_filter.lower() not in fac_name.lower() and faculty_filter.lower() not in fac_code.lower():
                    continue
            if search_filter:
                full_name = (student.get_full_name() or '').lower()
                uname = student.username.lower()
                reg_num = (student.reg_number or student.registration_number or '').lower()
                if search_filter not in full_name and search_filter not in uname and search_filter not in reg_num:
                    continue

            started_at_eat = timezone.localtime(started_at).strftime('%Y-%m-%d %H:%M:%S EAT') if started_at else None
            completed_at_eat = timezone.localtime(completed_at).strftime('%Y-%m-%d %H:%M:%S EAT') if completed_at else None
            students_list.append({
                'id': student.id,
                'username': student.username,
                'name': student.get_full_name() or student.username,
                'reg_number': student.reg_number or student.registration_number or 'N/A',
                'faculty_name': fac_name,
                'faculty_code': fac_code,
                'course_name': test.course.name if test.course else '',
                'course_code': test.course.code if test.course else '',
                'course_unit_name': unit_name,
                'year_of_study': student.year_of_study,
                'semester': student.semester,
                'status': s_status,
                'started_at': started_at,
                'started_at_eat': started_at_eat,
                'completed_at': completed_at,
                'completed_at_eat': completed_at_eat,
                'submission_type': att.submission_type if (att and att.completed_at) else ('in_progress' if att else None),
                'submission_type_display': att.get_submission_type_display_safe() if att else 'Not Attempted',
                'score': score,
                'tab_switches_count': tab_switches,
                'auto_submitted_reason': auto_reason,
                'is_late': is_late
            })

        return Response({
            'test_id': test.id,
            'title': test.title,
            'course_code': test.course.code if test.course else '',
            'scheduled_start': test.scheduled_start,
            'due_date': test.due_date,
            'duration_minutes': test.duration_minutes,
            'test_status': test_status,
            'counts': counts,
            'by_faculty': by_faculty,
            'by_course_unit': by_course_unit,
            'students': students_list
        })

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator])
    def publish(self, request, pk=None):
        test_obj = self.get_object()
        user = request.user
        if user.role == 'lecturer' and test_obj.lecturer != user:
            raise serializers.ValidationError({"detail": "Permission Denied: Only the lecturer who set the test can publish or unpublish it."})
        test_obj.is_published = not test_obj.is_published
        test_obj.save()
        log_system_event(user, f"Test Publication Status set to {test_obj.is_published} for {test_obj.title}", level="INFO")
        return Response({
            'detail': f"Test publication status set to {'PUBLISHED' if test_obj.is_published else 'DRAFT'}.",
            'is_published': test_obj.is_published
        })

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsDean])
    def preview_scorecard(self, request, pk=None):
        test_obj = self.get_object()
        questions = test_obj.questions.all().order_by('section', 'order_index', 'id')
        questions_data = TestQuestionLecturerSerializer(questions, many=True).data

        test_attempts = TestAttempt.objects.filter(test=test_obj, completed_at__isnull=False)
        total_candidates = test_attempts.count()
        avg_score = test_attempts.aggregate(models.Avg('score'))['score__avg']
        passed_count = test_attempts.filter(passed=True).count()
        performance_summary = {
            'total_candidates': total_candidates,
            'avg_score': round(avg_score, 1) if avg_score is not None else None,
            'pass_rate': round(passed_count / total_candidates * 100.0, 1) if total_candidates > 0 else 0.0
        }

        return Response({
            'id': test_obj.id,
            'title': test_obj.title,
            'category': test_obj.category,
            'category_display': test_obj.get_category_display(),
            'course_code': test_obj.course.code,
            'course_name': test_obj.course.name,
            'course_unit_code': test_obj.course_unit.code if test_obj.course_unit else None,
            'course_unit_name': test_obj.course_unit.name if test_obj.course_unit else None,
            'lecturer': test_obj.lecturer_id,
            'lecturer_name': test_obj.lecturer.get_full_name() or test_obj.lecturer.username,
            'duration_minutes': test_obj.duration_minutes,
            'total_marks': test_obj.total_marks,
            'pass_percentage': float(getattr(test_obj, 'pass_mark', getattr(test_obj, 'pass_percentage', 50.0)) or 50.0),
            'pass_mark': float(getattr(test_obj, 'pass_mark', getattr(test_obj, 'pass_percentage', 50.0)) or 50.0),
            'allowed_attempts': test_obj.allowed_attempts,
            'is_published': test_obj.is_published,
            'is_results_released': test_obj.is_results_released,
            'year_of_study': test_obj.year_of_study,
            'scheduled_start': test_obj.scheduled_start,
            'due_date': test_obj.due_date,
            'performance_summary': performance_summary,
            'total_questions': questions.count(),
            'questions': questions_data,
            'preview_mode': True,
            'card_type': 'test_scorecard'
        })

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin])
    def release_results(self, request, pk=None):
        test_obj = self.get_object()
        if request.user.role == 'lecturer' and test_obj.lecturer != request.user:
            raise serializers.ValidationError({"detail": "Permission Denied: Only the lecturer who set the test can release or withhold its results."})
        new_val = request.data.get('is_results_released')
        if new_val is not None:
            test_obj.is_results_released = bool(new_val)
        else:
            test_obj.is_results_released = not test_obj.is_results_released
        test_obj.save()
        log_system_event(request.user, f"Test Results Release Status set to {test_obj.is_results_released} for {test_obj.title}", level="INFO")

        if test_obj.is_results_released:
            candidate_students = User.objects.filter(test_attempts__test=test_obj).distinct()
            for cand in candidate_students:
                create_notification(
                    recipient=cand,
                    sender=request.user,
                    title=f"📢 Test Results Released: {test_obj.title}",
                    message=f"Official scorecards and results for test '{test_obj.title}' ({getattr(test_obj.course, 'code', '')}) have been released.",
                    notification_type='results_released',
                    action_url=f"/dashboard/tests/{test_obj.id}/results/",
                    metadata={'test_id': test_obj.id}
                )

        return Response({
            'detail': f"Test results release status set to {'RELEASED' if test_obj.is_results_released else 'WITHHELD'}.",
            'is_results_released': test_obj.is_results_released
        })

    @action(detail=True, methods=['get', 'post'], url_path='questions')
    def questions(self, request, pk=None):
        test_obj = self.get_object()
        user = request.user

        if request.method == 'GET':
            questions = list(test_obj.questions.all().order_by('section', 'order_index', 'id'))
            if user.role == 'student':
                # Shuffle test questions for each student launch or attempt to have a different sequence of the same questions
                attempt = TestAttempt.objects.filter(student=user, test=test_obj).order_by('-started_at').first()
                seed_key = f"{attempt.id if attempt else user.id}_{user.id}_{test_obj.id}"
                rng = random.Random(seed_key)

                # Group questions by section, shuffle within each section, and flatten
                sections = collections.OrderedDict()
                for q in questions:
                    sec = getattr(q, 'section', 'A') or 'A'
                    sections.setdefault(sec, []).append(q)

                shuffled_questions = []
                for sec, q_list in sections.items():
                    sec_copy = list(q_list)
                    rng.shuffle(sec_copy)
                    shuffled_questions.extend(sec_copy)

                serializer = TestQuestionStudentSerializer(shuffled_questions, many=True)
            else:
                serializer = TestQuestionLecturerSerializer(questions, many=True)
            return Response(serializer.data)

        elif request.method == 'POST':
            if user.role not in ['lecturer', 'admin', 'platform_coordinator', 'faculty_admin']:
                return Response({'detail': 'Only lecturers or staff can add test questions.'}, status=status.HTTP_403_FORBIDDEN)
            if user.role == 'lecturer' and test_obj.lecturer != user:
                return Response({'detail': 'Permission Denied: You can only add questions to your own created tests.'}, status=status.HTTP_403_FORBIDDEN)
            
            data = request.data.copy()
            data['test'] = test_obj.id
            serializer = TestQuestionLecturerSerializer(data=data)
            serializer.is_valid(raise_exception=True)
            serializer.save()
            return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator])
    def import_txt_questions(self, request, pk=None):
        test_obj = self.get_object()
        if request.user.role == 'lecturer' and test_obj.lecturer != request.user:
            return Response({'detail': 'Permission Denied: You can only import questions into tests that you created.'}, status=status.HTTP_403_FORBIDDEN)
        txt_file = request.FILES.get('file') or request.FILES.get('txt_file')
        txt_content = request.data.get('content') or request.data.get('text') or ''

        if txt_file:
            txt_content = txt_file.read().decode('utf-8-sig', errors='ignore')

        if not txt_content.strip():
            return Response({'detail': 'Please provide a .txt file or paste Aiken question text.'}, status=status.HTTP_400_BAD_REQUEST)

        parsed_questions = parse_aiken_questions(txt_content)
        if not parsed_questions:
            return Response({'detail': 'No valid Aiken-format questions were found in the text file. Please ensure format: Question text, A. option, B. option, ANSWER: X.'}, status=status.HTTP_400_BAD_REQUEST)

        created_objs = []
        for q in parsed_questions:
            created_objs.append(TestQuestion(
                test=test_obj,
                question_text=q['question_text'],
                question_type='mcq',
                option_a=q['option_a'],
                option_b=q['option_b'],
                option_c=q['option_c'] or 'N/A',
                option_d=q['option_d'] or 'N/A',
                correct_answer=q['correct_answer'],
                points=1.0
            ))
        TestQuestion.objects.bulk_create(created_objs)

        msg = f"Successfully translated & imported {len(created_objs)} questions from text file into test '{test_obj.title}'."
        log_system_event(request.user, "TEST_TXT_QUESTIONS_IMPORTED", level="INFO", details=msg)
        return Response({
            'detail': msg,
            'count': len(created_objs),
            'questions': TestQuestionLecturerSerializer(created_objs, many=True).data
        })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator])
    def create_from_txt(self, request):
        txt_file = request.FILES.get('file') or request.FILES.get('txt_file')
        txt_content = request.data.get('content') or request.data.get('text') or ''
        title = request.data.get('title') or 'New Test Paper'
        category = request.data.get('category') or 'quiz'
        course_id = request.data.get('course') or request.data.get('course_id')
        course_unit_id = request.data.get('course_unit') or request.data.get('course_unit_id')
        duration_minutes = int(request.data.get('duration_minutes', 30))
        total_marks = int(request.data.get('total_marks', 100))
        pass_percentage = float(request.data.get('pass_percentage', 50.0))
        allowed_attempts = int(request.data.get('allowed_attempts', 1))
        year_of_study = int(request.data.get('year_of_study', 0))
        scheduled_start = request.data.get('scheduled_start') or None
        due_date = request.data.get('due_date') or None

        if txt_file:
            txt_content = txt_file.read().decode('utf-8-sig', errors='ignore')

        if not txt_content.strip():
            return Response({'detail': 'Please upload a .txt file or paste Aiken question text.'}, status=status.HTTP_400_BAD_REQUEST)

        parsed_questions = parse_aiken_questions(txt_content)
        if not parsed_questions:
            return Response({'detail': 'No valid Aiken-format questions were found in the text file.'}, status=status.HTTP_400_BAD_REQUEST)

        course = None
        if course_id:
            course = Course.objects.filter(id=course_id).first()
        elif course_unit_id:
            cu = CourseUnit.objects.filter(id=course_unit_id).first()
            if cu:
                course = cu.course
        if not course:
            course = Course.objects.first()

        course_unit = CourseUnit.objects.filter(id=course_unit_id).first() if course_unit_id else None
        if course_unit and course_unit.name and course_unit.name.lower() not in title.lower():
            title = f"{title} - {course_unit.name}"

        test_obj = Test.objects.create(
            course=course,
            course_unit=course_unit,
            lecturer=request.user,
            title=title,
            category=category,
            duration_minutes=duration_minutes,
            total_marks=total_marks,
            pass_percentage=pass_percentage,
            allowed_attempts=allowed_attempts,
            year_of_study=year_of_study,
            scheduled_start=scheduled_start,
            due_date=due_date,
            is_published=False,
            is_results_released=True
        )

        created_objs = []
        for q in parsed_questions:
            created_objs.append(TestQuestion(
                test=test_obj,
                question_text=q['question_text'],
                question_type='mcq',
                option_a=q['option_a'],
                option_b=q['option_b'],
                option_c=q['option_c'] or 'N/A',
                option_d=q['option_d'] or 'N/A',
                correct_answer=q['correct_answer'],
                points=1.0
            ))
        TestQuestion.objects.bulk_create(created_objs)

        msg = f"Successfully created test '{test_obj.title}' with {len(created_objs)} questions translated from text file!"
        log_system_event(request.user, "TEST_CREATED_FROM_TXT", level="INFO", details=msg)
        return Response({
            'detail': msg,
            'test': TestSerializer(test_obj).data,
            'questions_count': len(created_objs)
        }, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin])
    def bulk_add_questions(self, request, pk=None):
        test_obj = self.get_object()
        sample_questions = [
            {
                "question_text": "What is the primary function of an Operating System Kernel?",
                "question_type": "mcq",
                "option_a": "Resource Management and Hardware Abstraction",
                "option_b": "Text Editing",
                "option_c": "Web Browsing",
                "option_d": "Graphic Design Rendering",
                "correct_answer": "A",
                "points": 2.0,
                "explanation": "The kernel is the core component managing hardware resources and providing system calls."
            },
            {
                "question_text": "In relational databases, Primary Keys can contain duplicate values.",
                "question_type": "tf",
                "option_a": "True",
                "option_b": "False",
                "correct_answer": "False",
                "points": 1.5,
                "explanation": "Primary keys must be strictly unique and non-null for every record."
            },
            {
                "question_text": "Which algorithm complexity represents logarithmic growth?",
                "question_type": "mcq",
                "option_a": "O(1)",
                "option_b": "O(n)",
                "option_c": "O(log n)",
                "option_d": "O(n^2)",
                "correct_answer": "C",
                "points": 2.0,
                "explanation": "O(log n) grows logarithmically as seen in binary search algorithms."
            }
        ]

        created = []
        for item in sample_questions:
            item['test'] = test_obj.id
            serializer = TestQuestionLecturerSerializer(data=item)
            if serializer.is_valid():
                serializer.save()
                created.append(serializer.data)

        return Response({
            'detail': f'Successfully added {len(created)} questions to question bank.',
            'questions': created
        })

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def export_txt(self, request, pk=None):
        if request.user.role == 'student':
            return Response({'detail': 'Unauthorized: Students are not permitted to export question papers.'}, status=status.HTTP_403_FORBIDDEN)
        test_obj = self.get_object()
        
        lines = []
        lines.append("=" * 80)
        lines.append("CLARKE INTERNATIONAL UNIVERSITY (CIU)")
        lines.append(f"CONTINUOUS ASSESSMENT / TEST: {test_obj.title.upper()} [{test_obj.get_category_display().upper()}]")
        lines.append("=" * 80)
        lines.append(f"Course: {test_obj.course.name} ({test_obj.course.code})")
        if test_obj.course_unit:
            lines.append(f"Course Unit: {test_obj.course_unit.name} ({test_obj.course_unit.code})")
        lines.append(f"Lecturer: {test_obj.lecturer.get_full_name() or test_obj.lecturer.username}")
        lines.append(f"Academic Year: {test_obj.academic_year or 'All'} | Semester: {test_obj.semester or 'All'}")
        lines.append(f"Duration: {test_obj.duration_minutes} minutes | Total Marks: {test_obj.total_marks} | Pass %: {test_obj.pass_percentage}%")
        lines.append(f"Special Test: {'Yes (Restricted to specific designated students)' if test_obj.is_special else 'No (Open to all enrolled students)'}")
        if test_obj.is_special:
            stud_names = [f"{s.get_full_name() or s.username} ({s.registration_number or s.username})" for s in test_obj.special_students.all()]
            lines.append(f"Authorized Students ({len(stud_names)}): {', '.join(stud_names) if stud_names else 'None specified'}")
        lines.append(f"Scheduled Start: {test_obj.scheduled_start.strftime('%Y-%m-%d %H:%M EAT') if test_obj.scheduled_start else 'Not set'}")
        lines.append(f"Due Date: {test_obj.due_date.strftime('%Y-%m-%d %H:%M EAT') if test_obj.due_date else 'Not set'}")
        lines.append("=" * 80)
        lines.append("")
        
        questions = test_obj.questions.all().order_by('id')
        lines.append(f"TOTAL QUESTIONS: {questions.count()}")
        lines.append("")
        
        for idx, q in enumerate(questions, start=1):
            lines.append(f"{idx}. {q.question_text.strip()} [Points: {q.points}]")
            if q.option_a:
                lines.append(f"A. {q.option_a.strip()}")
            if q.option_b:
                lines.append(f"B. {q.option_b.strip()}")
            if q.option_c:
                lines.append(f"C. {q.option_c.strip()}")
            if q.option_d:
                lines.append(f"D. {q.option_d.strip()}")
            lines.append(f"ANSWER: {q.correct_answer}")
            lines.append("")
            
        content = "\n".join(lines)
        safe_title = "".join(c for c in test_obj.title if c.isalnum() or c in (' ', '_', '-')).strip().replace(' ', '_')
        filename = f"{test_obj.course.code}_{safe_title}_Test.txt"
        response = HttpResponse(content, content_type='text/plain; charset=utf-8')
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        return response

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsStudent])
    def start_attempt(self, request, pk=None):
        test_obj = self.get_object()
        student = request.user
        now = timezone.now()

        # Check for active attempt first to allow seamless resumption after blackout/browser close
        active_attempt = TestAttempt.objects.filter(student=student, test=test_obj, completed_at__isnull=True).first()
        if active_attempt:
            effective_stop = None
            if active_attempt.started_at and test_obj.duration_minutes:
                effective_stop = active_attempt.started_at + timezone.timedelta(minutes=test_obj.duration_minutes)
            if test_obj.due_date:
                effective_stop = min(effective_stop, test_obj.due_date) if effective_stop else test_obj.due_date

            grace_cutoff = (effective_stop + timezone.timedelta(minutes=3)) if effective_stop else None
            if grace_cutoff and now > grace_cutoff:
                auto_finalize_expired_attempts(test=test_obj, student=student)
                return Response({'detail': 'Your test duration and 3-minute grace period have expired. Your attempt has been submitted.'}, status=status.HTTP_400_BAD_REQUEST)

            started_at_eat = timezone.localtime(active_attempt.started_at).strftime('%Y-%m-%d %H:%M:%S EAT') if active_attempt.started_at else 'Unknown'
            log_system_event(
                student,
                "TEST_ATTEMPT_RESUMED",
                level="INFO",
                details=f"Test '{test_obj.title}' (Attempt #{active_attempt.attempt_number}) resumed by student {student.username} after blackout or disconnect. Original Student Started (EAT): {started_at_eat}."
            )
            return Response(TestAttemptSerializer(active_attempt, context={'request': request}).data)

        if student.must_change_password:
            log_system_event(
                student,
                "TEST_LAUNCH_BLOCKED_OTP_PASSWORD_CHANGE_REQUIRED",
                level="WARNING",
                details=f"Test launch blocked for student {student.username} ({test_obj.title}): Initial one-time password change required. Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': 'Security Requirement: You must change your initial one-time password before starting any test. Please set your new password.'}, status=status.HTTP_403_FORBIDDEN)

        # Special Test Check: if test is special, student must be in special_students!
        if test_obj.is_special and not test_obj.special_students.filter(id=student.id).exists():
            log_system_event(
                student,
                "TEST_LAUNCH_BLOCKED_SPECIAL_RESTRICTION",
                level="WARNING",
                details=f"Test launch blocked for student {student.username} ({test_obj.title}): Special test restricted to designated students. Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': 'Test Access Denied: This is a special test restricted to designated students.'}, status=status.HTTP_403_FORBIDDEN)

        # Fee Gate: Test requires at least 50% tuition clearance or CIU Cleared Students API verification!
        acad = getattr(test_obj, 'academic_year', None) or getattr(student, 'academic_year', '2026/2027') or '2026/2027'
        sem = str(test_obj.semester if test_obj.semester in [1, 2] else (student.semester or 1))
        clearance = check_student_clearance(student, examtype="TESTS", acad=acad, sem=sem)
        if not clearance['is_test_cleared']:
            log_system_event(
                student,
                "TEST_LAUNCH_BLOCKED_FEE_GATE",
                level="WARNING",
                details=f"Test launch blocked for student {student.username} ({test_obj.title}): At least 50% tuition clearance required (Current: {clearance['tuition_paid_percentage']}% via {clearance['source']}). Student Started (EAT) time was NOT logged."
            )
            return Response({
                'detail': f"Test Access Denied: At least 50% tuition fee clearance or CIU Cleared Students API verification is required to access quizzes and tests. Current clearance: {clearance['tuition_paid_percentage']}% ({clearance['source']})."
            }, status=status.HTTP_403_FORBIDDEN)

        if not test_obj.is_published:
            log_system_event(
                student,
                "TEST_LAUNCH_BLOCKED_UNPUBLISHED",
                level="WARNING",
                details=f"Test launch blocked for student {student.username} ({test_obj.title}): Test is currently unpublished. Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': 'This test is currently unpublished.'}, status=status.HTTP_400_BAD_REQUEST)

        # Scheduled Date & Time Availability check (Ugandan East Africa Time UTC+3)
        now = timezone.now()
        if test_obj.scheduled_start and now < test_obj.scheduled_start:
            log_system_event(
                student,
                "TEST_LAUNCH_BLOCKED_PREMATURE",
                level="WARNING",
                details=f"Test launch blocked for student {student.username} ({test_obj.title}): Scheduled for {test_obj.scheduled_start.strftime('%Y-%m-%d %H:%M')} EAT (not yet open). Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': f'Test Access Denied: This test is scheduled for {test_obj.scheduled_start.strftime("%Y-%m-%d %H:%M")} EAT and is not yet open.'}, status=status.HTTP_400_BAD_REQUEST)

        # Hard Due Date cutoff & Scheduled stop time + 3 min grace
        if test_obj.due_date and now > test_obj.due_date:
            log_system_event(
                student,
                "TEST_LAUNCH_BLOCKED_TIME_EXPIRED",
                level="WARNING",
                details=f"Test launch blocked for student {student.username} ({test_obj.title}): Deadline (due date) passed ({test_obj.due_date.strftime('%Y-%m-%d %H:%M')} EAT). Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': 'Test Access Denied: The deadline (due date) for submitting this test has passed.'}, status=status.HTTP_400_BAD_REQUEST)

        if test_obj.scheduled_start and test_obj.duration_minutes:
            test_cutoff = test_obj.scheduled_start + timezone.timedelta(minutes=test_obj.duration_minutes + 3)
            if now > test_cutoff:
                log_system_event(
                    student,
                    "TEST_LAUNCH_BLOCKED_TIME_EXPIRED",
                    level="WARNING",
                    details=f"Test launch blocked for student {student.username} ({test_obj.title}): Test window and 3-minute grace period expired. Student Started (EAT) time was NOT logged."
                )
                return Response({'detail': 'Test Access Denied: The test period has expired.'}, status=status.HTTP_400_BAD_REQUEST)

        # Auto-finalize any elapsed attempts
        auto_finalize_expired_attempts(test=test_obj, student=student)

        user_attempts = TestAttempt.objects.filter(student=request.user, test=test_obj)
        completed_count = user_attempts.filter(completed_at__isnull=False).count()

        if test_obj.allowed_attempts > 0 and completed_count >= test_obj.allowed_attempts:
            log_system_event(
                student,
                "TEST_LAUNCH_BLOCKED_MAX_ATTEMPTS",
                level="WARNING",
                details=f"Test launch blocked for student {student.username} ({test_obj.title}): Maximum allowed attempts ({test_obj.allowed_attempts}) reached. Student Started (EAT) time was NOT logged."
            )
            return Response({'detail': f'Maximum allowed attempts ({test_obj.allowed_attempts}) reached for this test.'}, status=status.HTTP_400_BAD_REQUEST)

        # Detect late attempt if started after scheduled stop time
        is_late = False
        if test_obj.scheduled_start:
            stop_time = test_obj.scheduled_start + timezone.timedelta(minutes=test_obj.duration_minutes)
            if now > stop_time:
                is_late = True

        attempt = TestAttempt.objects.create(
            student=request.user,
            test=test_obj,
            attempt_number=completed_count + 1,
            is_late=is_late
        )
        started_at_eat = timezone.localtime(attempt.started_at).strftime('%Y-%m-%d %H:%M:%S EAT')
        log_system_event(
            student,
            "TEST_LAUNCH_SUCCESS",
            level="AUDIT",
            details=f"Test '{test_obj.title}' (Attempt #{attempt.attempt_number}) launched successfully by student {student.username}. Student Started (EAT): {started_at_eat}."
        )
        return Response(TestAttemptSerializer(attempt, context={'request': request}).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], url_path='allow-reattempt', permission_classes=[permissions.IsAuthenticated])
    def allow_reattempt(self, request, pk=None):
        test_obj = self.get_object()
        user = request.user
        if user.role not in ['admin', 'platform_coordinator'] and not user.is_superuser:
            return Response(
                {'detail': 'Permission Denied: Only system administrators can allow test reattempts.'},
                status=status.HTTP_403_FORBIDDEN
            )
        attempt_id = request.data.get('attempt_id')
        student_id = request.data.get('student_id')
        attempt = None
        if attempt_id:
            attempt = TestAttempt.objects.filter(test=test_obj, id=attempt_id).first()
        elif student_id:
            attempt = TestAttempt.objects.filter(test=test_obj, student_id=student_id).order_by('-started_at').first()
        if not attempt:
            return Response({'detail': 'Test attempt not found.'}, status=status.HTTP_404_NOT_FOUND)

        view = TestAttemptViewSet()
        view.request = request
        view.kwargs = {'pk': attempt.id}
        view.format_kwarg = None
        return view.allow_reattempt(request, pk=attempt.id)

    @action(detail=True, methods=['get'], permission_classes=[permissions.AllowAny])
    def export_csv(self, request, pk=None):
        authenticate_token_param(request)
        if not request.user or not request.user.is_authenticated or request.user.role not in ['admin', 'platform_coordinator', 'lecturer', 'dean', 'dvc', 'registrar', 'faculty_admin']:
            return Response({'detail': 'Authentication credentials were not provided or unauthorized.'}, status=status.HTTP_401_UNAUTHORIZED)

        test_obj = self.get_object()
        if request.user.role == 'lecturer' and test_obj.lecturer != request.user:
            return Response({'detail': 'Permission Denied: You can only export submissions from your own created tests.'}, status=status.HTTP_403_FORBIDDEN)
        attempts = test_obj.attempts.select_related('student').all()

        response = HttpResponse(content_type='text/csv')
        response['Content-Disposition'] = f'attachment; filename="Test_Results_{test_obj.course.code}_{test_obj.id}.csv"'

        writer = csv.writer(response)
        writer.writerow(['Student Username', 'Full Name', 'Reg Number', 'Email', 'Test Title', 'Category', 'Course Code', 'Score (%)', 'Passed Status', 'Start Time (EAT)', 'Submitted At (EAT)', 'Submission Type', 'Tab Switches', 'Attempt #', 'Is Late', 'Late Reason'])

        for att in attempts:
            writer.writerow([
                att.student.username,
                att.student.get_full_name(),
                att.student.reg_number or att.student.registration_number or 'N/A',
                att.student.email,
                test_obj.title,
                test_obj.category,
                test_obj.course.code,
                att.score,
                'PASSED' if att.passed else 'FAILED',
                att.started_at.strftime('%Y-%m-%d %H:%M:%S') if att.started_at else 'N/A',
                att.completed_at.strftime('%Y-%m-%d %H:%M:%S') if att.completed_at else 'In Progress',
                att.get_submission_type_display_safe(),
                att.tab_switches_count,
                att.attempt_number,
                'YES' if att.is_late else 'NO',
                att.late_submission_reason or ''
            ])

        return response

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsLecturer | IsFacultyAdmin)])
    def bulk_delete(self, request):
        user = request.user
        test_ids = request.data.get('test_ids') or request.data.get('ids', [])
        if not test_ids:
            return Response({'detail': 'test_ids list is required.'}, status=status.HTTP_400_BAD_REQUEST)
        qs = self.get_queryset().filter(id__in=test_ids)
        if user.role == 'lecturer':
            qs = qs.filter(lecturer=user)
        count = qs.count()
        if count == 0:
            return Response({'detail': 'No matching tests found to delete.'}, status=status.HTTP_404_NOT_FOUND)
        qs.delete()
        log_system_event(user, "BULK_TEST_DELETE_SUCCESS", level="AUDIT", details=f"Deleted {count} test(s) in bulk.")
        return Response({'detail': f'Successfully deleted {count} test(s).', 'count': count})

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, (IsAdmin | IsLecturer)])
    def bulk_publish(self, request):
        user = request.user
        test_ids = request.data.get('test_ids') or request.data.get('ids', [])
        is_published = request.data.get('is_published', True)
        if not test_ids:
            return Response({'detail': 'test_ids list is required.'}, status=status.HTTP_400_BAD_REQUEST)
        qs = self.get_queryset().filter(id__in=test_ids)
        if user.role == 'lecturer':
            qs = qs.filter(lecturer=user)
        count = qs.update(is_published=is_published)
        status_label = "published" if is_published else "unpublished"
        log_system_event(user, "BULK_TEST_PUBLISH_SUCCESS", level="AUDIT", details=f"Bulk {status_label} {count} test(s).")
        return Response({'detail': f'Successfully {status_label} {count} test(s).', 'count': count})

# 10. Test Attempt ViewSet
class TestAttemptViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = TestAttemptSerializer

    def get_queryset(self):
        user = self.request.user
        qs = TestAttempt.objects.all().order_by('-started_at')
        if not user or not user.is_authenticated:
            return qs.none()
        if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            qs = qs.filter(
                models.Q(test__course__faculty__in=assigned_facs) |
                models.Q(test__course_unit__course__faculty__in=assigned_facs) |
                models.Q(test__additional_courses__faculty__in=assigned_facs) |
                models.Q(test__additional_course_units__course__faculty__in=assigned_facs) |
                models.Q(student__faculty__in=assigned_facs)
            ).distinct()
        elif user.role == 'student':
            qs = qs.filter(student=user)
        elif user.role == 'lecturer':
            qs = qs.filter(test__lecturer=user)

        unit_id = self.request.query_params.get('course_unit') or self.request.query_params.get('unit')
        lecturer_id = self.request.query_params.get('lecturer')
        test_id = self.request.query_params.get('test')
        course_param = self.request.query_params.get('courses') or self.request.query_params.get('course') or self.request.query_params.get('course_id')
        faculty_param = self.request.query_params.get('faculties') or self.request.query_params.get('faculty')
        academic_year = self.request.query_params.get('academic_years') or self.request.query_params.get('academic_year')
        status_param = self.request.query_params.get('status')

        if unit_id and str(unit_id).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            u_str = str(unit_id).strip()
            if u_str.isdigit():
                qs = qs.filter(test__course_unit_id=int(u_str))
            else:
                qs = qs.filter(models.Q(test__course_unit__code__iexact=u_str) | models.Q(test__course_unit__name__icontains=u_str))
        if lecturer_id:
            qs = qs.filter(test__lecturer_id=lecturer_id)
        if test_id:
            qs = qs.filter(test_id=test_id)
        if course_param and str(course_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            c_items = [x.strip() for x in str(course_param).split(',') if x.strip()]
            c_q = models.Q()
            for item in c_items:
                if item.isdigit():
                    cid = int(item)
                    c_q |= models.Q(test__course_id=cid) | models.Q(test__additional_courses__id=cid)
                else:
                    c_q |= models.Q(test__course__code__iexact=item) | models.Q(test__additional_courses__code__iexact=item)
            qs = qs.filter(c_q)
        if faculty_param and str(faculty_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            f_items = [x.strip() for x in str(faculty_param).split(',') if x.strip()]
            f_q = models.Q()
            for item in f_items:
                if item.isdigit():
                    fid = int(item)
                    f_q |= models.Q(test__course__faculty_id=fid) | models.Q(student__faculty_id=fid)
                else:
                    f_q |= models.Q(test__course__faculty__code__iexact=item) | models.Q(student__faculty__code__iexact=item)
            qs = qs.filter(f_q)
        if academic_year and str(academic_year).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            ay_items = [x.strip() for x in str(academic_year).split(',') if x.strip()]
            qs = qs.filter(models.Q(test__academic_year__in=ay_items) | models.Q(student__academic_year__in=ay_items))
        if status_param and str(status_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            st = str(status_param).strip().lower()
            if st == 'passed':
                qs = qs.filter(models.Q(passed=True) | models.Q(score__gte=models.F('test__pass_percentage')))
            elif st == 'failed':
                qs = qs.filter(passed=False, score__lt=models.F('test__pass_percentage'))
            elif st == 'completed':
                qs = qs.filter(completed_at__isnull=False)
            elif st == 'in_progress':
                qs = qs.filter(completed_at__isnull=True)

        # Auto-finalize unsubmitted attempts where the assessment and 3-minute grace period have ended
        auto_finalize_expired_attempts(student=user if user.role == 'student' else None)

        return qs.select_related(
            'student', 'student__faculty',
            'test', 'test__course', 'test__course__faculty', 'test__course_unit', 'test__lecturer'
        ).prefetch_related(
            'test__additional_courses', 'test__additional_course_units'
        )

    @action(detail=True, methods=['post'], url_path='save-progress', permission_classes=[permissions.IsAuthenticated, IsStudent])
    def save_progress(self, request, pk=None):
        attempt = self.get_object()
        if attempt.student != request.user:
            return Response({'detail': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
        if attempt.completed_at:
            return Response({'detail': 'Attempt already completed.'}, status=status.HTTP_400_BAD_REQUEST)

        answers = request.data.get('answers')
        tab_switches = request.data.get('tab_switches')
        telemetry_events = request.data.get('telemetry_events') or []

        update_fields = []
        if isinstance(answers, dict):
            merged = _merge_attempt_answers(attempt.answers, answers)
            attempt.answers = merged
            update_fields.append('answers')

        if isinstance(tab_switches, int) and tab_switches >= attempt.tab_switches_count:
            attempt.tab_switches_count = tab_switches
            update_fields.append('tab_switches_count')

        if update_fields:
            attempt.save(update_fields=update_fields)

        answered_count = len([k for k, v in (attempt.answers or {}).items() if not str(k).endswith('_graph') and v not in (None, '', {})])
        if telemetry_events:
            _log_assessment_telemetry_events(
                user=request.user,
                assessment_type='test',
                paper_title=attempt.test.title if attempt.test else 'Test',
                attempt_id=attempt.id,
                events=telemetry_events,
                answered_count=answered_count,
            )

        return Response({
            'status': 'progress_saved',
            'answered_count': answered_count,
            'saved_at': timezone.now().isoformat(),
            'saved_at_eat': timezone.localtime(timezone.now()).strftime('%Y-%m-%d %H:%M:%S EAT'),
            'answers': attempt.answers or {},
        })

    @action(detail=True, methods=['post'], url_path='allow-reattempt', permission_classes=[permissions.IsAuthenticated])
    def allow_reattempt(self, request, pk=None):
        """
        Allows system administrators (admin, platform_coordinator, superuser) to grant a candidate
        reattempt on a continuous assessment test in case of false submission, while assessment time is still active.
        """
        user = request.user
        if user.role not in ['admin', 'platform_coordinator'] and not user.is_superuser:
            return Response(
                {'detail': 'Permission Denied: Only system administrators can allow test reattempts.'},
                status=status.HTTP_403_FORBIDDEN
            )

        attempt = self.get_object()
        test_obj = attempt.test
        now = timezone.now()

        # Check if assessment time is still active or going on
        grace_window = timezone.timedelta(minutes=3)
        is_active = True
        reason = ""

        if test_obj.due_date and now > (test_obj.due_date + grace_window):
            is_active = False
            reason = f"The test due date ({timezone.localtime(test_obj.due_date).strftime('%Y-%m-%d %H:%M')} EAT) has passed."
        elif test_obj.scheduled_start and test_obj.duration_minutes:
            test_cutoff = test_obj.scheduled_start + timezone.timedelta(minutes=test_obj.duration_minutes + 3)
            if now > test_cutoff:
                is_active = False
                reason = f"The scheduled test period ended at {timezone.localtime(test_cutoff).strftime('%Y-%m-%d %H:%M')} EAT."

        force = bool(request.data.get('force', False))
        if not is_active and not force:
            return Response(
                {'detail': f"Assessment time is no longer active. {reason} System admins can only allow reattempts while assessment time is active."},
                status=status.HTTP_400_BAD_REQUEST
            )

        additional_minutes = int(request.data.get('additional_minutes', 0) or 0)
        reset_answers = bool(request.data.get('reset_answers', False))

        if attempt.completed_at and now > attempt.completed_at:
            locked_duration = now - attempt.completed_at
            if attempt.started_at:
                attempt.started_at = attempt.started_at + locked_duration

        if additional_minutes > 0:
            if attempt.started_at:
                attempt.started_at = attempt.started_at + timezone.timedelta(minutes=additional_minutes)

        if reset_answers:
            attempt.answers = {}

        attempt.completed_at = None
        attempt.auto_submitted_reason = None
        attempt.submission_type = 'manual'
        attempt.tab_switches_count = 0
        attempt.passed = False
        attempt.save()

        log_system_event(
            user,
            "TEST_ATTEMPT_REOPENED_FOR_REATTEMPT",
            level="AUDIT",
            details=f"System Admin {user.username} allowed student {attempt.student.username} to reattempt test '{test_obj.title}' (Attempt ID: {attempt.id}) due to false submission. Progress restored, assessment reopened."
        )

        return Response({
            'detail': f"Reattempt successfully granted for candidate {attempt.student.username}. The attempt has been reopened and the student can resume their test.",
            'attempt': TestAttemptSerializer(attempt, context={'request': request}).data
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='submit', permission_classes=[permissions.IsAuthenticated, IsStudent])
    def submit_test(self, request, pk=None):
        attempt = self.get_object()
        if attempt.student != request.user:
            return Response({'detail': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        now = timezone.now()
        test_obj = attempt.test

        # Check if attempt was completed. If it was auto-finalized by system due-date background task within last 15 mins,
        # allow accepting student's real answers payload and updating progress/autograding!
        if attempt.completed_at:
            is_system_autofinalized = (
                attempt.submission_type == 'system' and
                'Auto-finalized' in (attempt.auto_submitted_reason or '') and
                (now - attempt.completed_at) < timezone.timedelta(minutes=15)
            )
            if not is_system_autofinalized:
                return Response({'detail': 'Attempt already completed.'}, status=status.HTTP_400_BAD_REQUEST)

        answers = request.data.get('answers', {})
        tab_switches = request.data.get('tab_switches', 0)
        auto_submitted_reason = (request.data.get('auto_submitted_reason') or '').strip() or None
        late_submission_reason = (request.data.get('late_submission_reason') or request.data.get('late_comment') or request.data.get('comment') or '').strip()
        sub_type_param = (request.data.get('submission_type') or '').strip().lower()
        is_manual_click = request.data.get('is_manual_click')

        # Sanitize legacy strings: "Student Submitted" or "Manual" is NOT an auto-submission reason!
        if auto_submitted_reason and auto_submitted_reason.lower() in ['student submitted', 'student submitted manually', 'manual']:
            auto_submitted_reason = None

        # Determine submission type strictly: No attempt is manual unless the student clicked submit!
        is_explicit_manual = bool(is_manual_click is True or (sub_type_param == 'manual' and not auto_submitted_reason))
        if is_explicit_manual:
            submission_type = 'manual'
            auto_submitted_reason = None
        else:
            if sub_type_param == 'security logs' or (auto_submitted_reason and any(k in auto_submitted_reason.lower() for k in ['tab switch', 'security', 'lockdown', 'blur'])):
                submission_type = 'security logs'
            else:
                submission_type = 'system'
            if not auto_submitted_reason:
                auto_submitted_reason = 'Duration Timeout: Test duration has expired.'

        # Hard Due Date Cutoff (system auto-submissions & security lockdown submissions are always accepted & autograded)
        grace_window = timezone.timedelta(minutes=3)
        is_auto_or_system = (submission_type in ['system', 'security logs'])
        if not is_auto_or_system and test_obj.due_date and now > (test_obj.due_date + grace_window):
            return Response({'detail': 'Test Access Denied: The 3-minute grace period following the test deadline (due date) has expired. Submissions are closed.'}, status=status.HTTP_400_BAD_REQUEST)

        is_late = attempt.is_late
        if test_obj.due_date and now > test_obj.due_date:
            is_late = True

        allotted_stop = attempt.started_at + timezone.timedelta(minutes=test_obj.duration_minutes)
        scheduled_stop = (test_obj.scheduled_start + timezone.timedelta(minutes=test_obj.duration_minutes)) if test_obj.scheduled_start else None

        if now > (allotted_stop + grace_window):
            is_late = True
        elif now > allotted_stop or (scheduled_stop and now > scheduled_stop):
            is_late = True

        # Merge student answers non-destructively with any previously saved in attempt.answers
        merged_answers = _merge_attempt_answers(attempt.answers, answers)

        test_questions = attempt.test.questions.all()
        total_points = 0.0
        earned_points = 0.0
        has_open_short = False

        for q in test_questions:
            q_pts = float(q.points or 1.0)
            total_points += q_pts
            student_ans = merged_answers.get(str(q.id))
            if q.question_type == 'short' and not (q.correct_answer or '').strip():
                has_open_short = True
            if student_ans is not None:
                if isinstance(student_ans, dict):
                    text_ans = student_ans.get('text', '')
                else:
                    text_ans = str(student_ans)
                if q.question_type == 'short':
                    if (q.correct_answer or '').strip() and str(text_ans).strip().lower() == str(q.correct_answer).strip().lower():
                        earned_points += q_pts
                else:
                    if (q.correct_answer or '').strip() and str(text_ans).strip().upper() == str(q.correct_answer).strip().upper():
                        earned_points += q_pts

        score_percent = (earned_points / total_points * 100.0) if total_points > 0 else 0.0
        pass_mark = float(getattr(attempt.test, 'pass_mark', getattr(attempt.test, 'pass_percentage', 50.0)) or 50.0)
        passed = score_percent >= pass_mark

        attempt.answers = merged_answers
        attempt.score = round(score_percent, 2)
        attempt.is_graded = not has_open_short
        attempt.passed = passed if attempt.is_graded else False
        attempt.tab_switches_count = max(attempt.tab_switches_count, tab_switches)
        attempt.auto_submitted_reason = auto_submitted_reason
        attempt.submission_type = submission_type
        attempt.completed_at = now
        attempt.is_late = is_late
        if late_submission_reason:
            attempt.late_submission_reason = late_submission_reason
        elif is_late and not attempt.late_submission_reason:
            if is_explicit_manual:
                attempt.late_submission_reason = 'Manual submission completed during post-deadline grace period.'
            else:
                attempt.late_submission_reason = auto_submitted_reason or 'Auto-submitted after scheduled stop time.'
        attempt.save()

        action_name = f"TEST_SUBMISSION_{submission_type.upper().replace(' ', '_')}"
        stu_name = request.user.get_full_name() or request.user.username
        stu_reg = request.user.reg_number or request.user.registration_number or 'N/A'
        lec_name = (attempt.test.lecturer.get_full_name() or attempt.test.lecturer.username) if attempt.test.lecturer else 'N/A'
        start_eat = attempt.started_at.strftime('%Y-%m-%d %H:%M:%S EAT') if attempt.started_at else 'N/A'
        sub_eat = now.strftime('%Y-%m-%d %H:%M:%S EAT')
        log_details = (
            f"Test Submission [{attempt.get_submission_type_display_safe()}]: {attempt.test.title} ({attempt.test.course.code}) | "
            f"Student: {stu_name} (Reg: {stu_reg}) | "
            f"Year: {request.user.year_of_study} | Sem: {request.user.semester} | "
            f"Lecturer: {lec_name} | "
            f"Start Time: {start_eat} | "
            f"Submission Time: {sub_eat} | "
            f"Submission Type: {attempt.get_submission_type_display_safe()} | "
            f"Score: {attempt.score}% | Passed: {passed} | Late: {attempt.is_late} | Tab Switches: {tab_switches}"
        )
        if auto_submitted_reason:
            log_details += f" | Reason: {auto_submitted_reason}"
        log_system_event(request.user, action_name, level="AUDIT", details=log_details)

        if attempt.test and attempt.test.lecturer:
            create_notification(
                recipient=attempt.test.lecturer,
                sender=request.user,
                title=f"📝 New Test Submission: {attempt.test.title}",
                message=f"Student {stu_name} ({stu_reg}) submitted their test for {getattr(attempt.test.course_unit, 'code', '') or getattr(attempt.test.course, 'code', '')}.",
                notification_type='submission',
                action_url=f"/dashboard/tests/{attempt.test.id}/results/",
                metadata={'test_id': attempt.test.id, 'attempt_id': attempt.id, 'student_id': request.user.id}
            )

        return Response(TestAttemptSerializer(attempt, context={'request': request}).data)

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def results(self, request, pk=None):
        attempt = self.get_object()
        user = request.user

        if user.role == 'student' and attempt.student != user:
            return Response({'detail': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        if user.role == 'student' and not attempt.test.is_results_released:
            return Response({
                'is_results_released': False,
                'detail': f"Results for '{attempt.test.title}' are currently withheld by the lecturer. Official scorecards will be published here once released.",
                'attempt': TestAttemptSerializer(attempt, context={'request': request}).data,
                'questions': []
            }, status=status.HTTP_200_OK)

        questions = attempt.test.questions.all()
        q_serializer = TestQuestionLecturerSerializer(questions, many=True)

        return Response({
            'is_results_released': True,
            'attempt': TestAttemptSerializer(attempt, context={'request': request}).data,
            'questions': q_serializer.data
        })

    @action(detail=True, methods=['post'], url_path='grade_structured', permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator | IsDean | IsFacultyAdmin])
    def grade_structured(self, request, pk=None):
        attempt = self.get_object()
        user = request.user
        if user.role == 'lecturer':
            assigned_cids = user.assigned_courses.values_list('id', flat=True)
            is_owner = (attempt.test.lecturer == user)
            is_assigned = (attempt.test.course_id in assigned_cids) or (attempt.test.course_unit and attempt.test.course_unit.lecturers.filter(id=user.id).exists())
            if not (is_owner or is_assigned):
                return Response({'detail': 'Permission Denied: You can only grade tests you created or are assigned to.'}, status=status.HTTP_403_FORBIDDEN)

        grades_data = request.data.get('grades', {})
        feedback = request.data.get('feedback', None)

        # Allow lecturer / authorized staff to optionally adjust exam max_score / weight / pass_mark
        # right during grading or grading review (including for past/ended exams without altering dates!)
        exam_obj = getattr(attempt, 'exam', None)
        exam_scoring_fields = []
        if exam_obj and 'exam_max_score' in request.data:
            raw_ms = request.data.get('exam_max_score')
            if raw_ms in (None, '', 'null', 'None'):
                exam_obj.max_score = None
                exam_scoring_fields.append('max_score')
            else:
                try:
                    ms_val = float(raw_ms)
                    if ms_val > 0:
                        exam_obj.max_score = round(ms_val, 2)
                        exam_scoring_fields.append('max_score')
                except (ValueError, TypeError):
                    pass
        if exam_obj and 'exam_weight_percentage' in request.data and request.data.get('exam_weight_percentage') not in (None, ''):
            try:
                ew_val = min(max(0.0, float(request.data.get('exam_weight_percentage'))), 100.0)
                exam_obj.exam_weight_percentage = round(ew_val, 2)
                exam_obj.coursework_weight_percentage = round(100.0 - exam_obj.exam_weight_percentage, 2)
                exam_scoring_fields.extend(['exam_weight_percentage', 'coursework_weight_percentage'])
            except (ValueError, TypeError):
                pass
        if exam_scoring_fields:
            exam_obj.save(update_fields=list(dict.fromkeys(exam_scoring_fields)))
            _recalculate_exam_attempts_for_scoring(exam_obj)

        current_grades = dict(attempt.structured_grades or {})
        if isinstance(grades_data, dict):
            for k, v in grades_data.items():
                current_grades[str(k)] = v
        if feedback is not None:
            current_grades['general_feedback'] = str(feedback)
            attempt.feedback = str(feedback)

        attempt.structured_grades = current_grades
        if hasattr(attempt, '_cached_points_breakdown_test'):
            delattr(attempt, '_cached_points_breakdown_test')

        from .serializers import _compute_attempt_points_breakdown
        breakdown = _compute_attempt_points_breakdown(attempt, assessment_type='test')
        earned_pts = breakdown['earned_points']
        total_pts = breakdown['total_points']
        final_pct = breakdown['computed_score_percentage']

        pass_mark = float(getattr(attempt.test, 'pass_mark', getattr(attempt.test, 'pass_percentage', 50.0)) or 50.0)
        attempt.score = final_pct
        attempt.passed = bool(final_pct >= pass_mark)
        attempt.is_graded = True
        attempt.save(update_fields=['score', 'structured_grades', 'feedback', 'is_graded', 'passed'])

        log_system_event(
            user,
            "TEST_ATTEMPT_GRADED",
            level="AUDIT",
            details=f"Graded test submission for student {attempt.student.username} ({attempt.student.get_full_name()}) on test '{attempt.test.title}'. Points: {earned_pts}/{total_pts} ({attempt.score}%), Outcome: {'PASSED' if attempt.passed else 'FAILED'}"
        )
        return Response(TestAttemptSerializer(attempt, context={'request': request}).data)

    @action(detail=True, methods=['post'], url_path='confirm_grade', permission_classes=[permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator | IsDean | IsFacultyAdmin])
    def confirm_grade(self, request, pk=None):
        attempt = self.get_object()
        user = request.user
        if user.role == 'lecturer':
            assigned_cids = user.assigned_courses.values_list('id', flat=True)
            is_owner = (attempt.test.lecturer == user)
            is_assigned = (attempt.test.course_id in assigned_cids) or (attempt.test.course_unit and attempt.test.course_unit.lecturers.filter(id=user.id).exists())
            if not (is_owner or is_assigned):
                return Response({'detail': 'Permission Denied: You can only grade tests you created or are assigned to.'}, status=status.HTTP_403_FORBIDDEN)

        custom_score = request.data.get('score')
        if custom_score is not None and custom_score != '':
            try:
                attempt.score = round(float(custom_score), 2)
            except (ValueError, TypeError):
                pass
        else:
            from .serializers import _compute_attempt_points_breakdown
            breakdown = _compute_attempt_points_breakdown(attempt, assessment_type='test')
            if breakdown['total_points'] > 0:
                attempt.score = breakdown['computed_score_percentage']

        pass_mark = float(getattr(attempt.test, 'pass_mark', getattr(attempt.test, 'pass_percentage', 50.0)) or 50.0)
        attempt.passed = bool((attempt.score or 0) >= pass_mark)
        attempt.is_graded = True
        attempt.save(update_fields=['score', 'passed', 'is_graded'])

        log_system_event(
            user,
            "TEST_GRADE_CONFIRMED",
            level="AUDIT",
            details=f"Grade confirmed for student {attempt.student.username} ({attempt.student.get_full_name()}) on test '{attempt.test.title}'. Final score: {attempt.score}%, Status: {'PASSED' if attempt.passed else 'FAILED'}"
        )
        return Response(TestAttemptSerializer(attempt, context={'request': request}).data)

# 11. Class Content ViewSet
class ClassContentViewSet(viewsets.ModelViewSet):
    serializer_class = ClassContentSerializer

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return ClassContent.objects.none()
        if user.role == 'student':
            student_courses = get_user_scoped_courses(user)
            qs = ClassContent.objects.filter(course__in=student_courses)
        elif user.role == 'lecturer':
            lecturer_courses = get_user_scoped_courses(user)
            qs = ClassContent.objects.filter(
                models.Q(lecturer=user) |
                models.Q(course__in=lecturer_courses)
            ).distinct()
        elif user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            qs = ClassContent.objects.filter(course__faculty__in=assigned_facs).distinct()
        else:
            qs = ClassContent.objects.all()

        course_param = self.request.query_params.get('course')
        if course_param and str(course_param).strip() and str(course_param).strip() != 'All':
            if str(course_param).strip().isdigit():
                qs = qs.filter(course_id=int(course_param.strip()))
            else:
                qs = qs.filter(course__code__iexact=str(course_param).strip())

        return qs.select_related('course', 'lecturer').order_by('-created_at')

    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), (IsLecturer | IsAdmin)()]

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == 'lecturer':
            course = serializer.validated_data.get('course')
            lecturer_courses = get_user_scoped_courses(user)
            if course and course not in lecturer_courses:
                raise serializers.ValidationError({"detail": "Permission Denied: You can only upload resources for your assigned courses."})
        content = serializer.save(lecturer=user)
        log_system_event(user, f"Class Content Uploaded: {content.title} ({content.course.code})", level="INFO")

# 12. Attendance Session ViewSet
class AttendanceSessionViewSet(viewsets.ModelViewSet):
    serializer_class = AttendanceSessionSerializer

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return AttendanceSession.objects.none()
        if user.role == 'student':
            student_courses = get_user_scoped_courses(user)
            return AttendanceSession.objects.filter(is_active=True, course__in=student_courses).order_by('-created_at')
        elif user.role == 'lecturer':
            return AttendanceSession.objects.filter(lecturer=user).order_by('-created_at')
        return AttendanceSession.objects.all().order_by('-created_at')

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == 'lecturer':
            course = serializer.validated_data.get('course')
            if course and not course.units.filter(lecturers=user).exists():
                raise serializers.ValidationError({"detail": "Permission Denied: You can only open attendance for your assigned courses."})
        code = str(random.randint(1000, 9999))
        session = serializer.save(lecturer=user, code=code, is_active=True)
        log_system_event(user, f"Attendance Session Opened: {session.course.code} (Code: {code})", level="INFO")

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsStudent])
    def check_in(self, request):
        session_id = request.data.get('session_id')
        code = request.data.get('code')

        try:
            session = AttendanceSession.objects.get(id=session_id, is_active=True)
        except AttendanceSession.DoesNotExist:
            return Response({'detail': 'Attendance session is closed or invalid.'}, status=status.HTTP_400_BAD_REQUEST)

        if session.code != code:
            return Response({'detail': 'Incorrect verification code.'}, status=status.HTTP_400_BAD_REQUEST)

        record, created = AttendanceRecord.objects.get_or_create(session=session, student=request.user)
        if not created:
            return Response({'detail': 'You have already checked in for this class session.'}, status=status.HTTP_400_BAD_REQUEST)

        return Response({'detail': 'Check-in successful! Attendance logged.'}, status=status.HTTP_201_CREATED)

import collections

def get_lecturer_assessment_compliance(user, faculty_param=None, academic_year_param=None, semester_param=None, course_param=None):
    """
    Computes which lecturers have set vs not set tests or exams for their assigned faculties/course units,
    along with comprehensive student performance metrics (submissions, average scores, pass rates, pass/fail counts)
    broken down by faculty and assigned courses.
    Accessible to admins, platform coordinators, executives (VC, DVC, Registrar), Deans, and Faculty Admins/Secretaries.
    """
    if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
        assigned_facs = get_user_assigned_faculties(user)
        lecturers = User.objects.filter(role='lecturer').filter(
            models.Q(faculty__in=assigned_facs) |
            models.Q(assigned_courses__faculty__in=assigned_facs) |
            models.Q(assigned_course_units__course__faculty__in=assigned_facs)
        ).distinct()
    elif user.role in ['admin', 'platform_coordinator', 'registrar', 'dvc', 'vc']:
        assigned_facs = Faculty.objects.all()
        lecturers = User.objects.filter(role='lecturer').distinct()
    elif user.role == 'lecturer':
        assigned_facs = get_user_assigned_faculties(user)
        lecturers = User.objects.filter(id=user.id)
    else:
        assigned_facs = Faculty.objects.none()
        lecturers = User.objects.none()

    if faculty_param and str(faculty_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
        f_clean = str(faculty_param).strip()
        if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            user_facs = get_user_assigned_faculties(user)
            if f_clean.isdigit():
                if not user_facs.filter(id=int(f_clean)).exists():
                    lecturers = User.objects.none()
            else:
                if not user_facs.filter(code__iexact=f_clean).exists():
                    lecturers = User.objects.none()

        if f_clean.isdigit():
            lecturers = lecturers.filter(
                models.Q(faculty_id=int(f_clean)) |
                models.Q(assigned_courses__faculty_id=int(f_clean)) |
                models.Q(assigned_course_units__course__faculty_id=int(f_clean))
            ).distinct()
        else:
            lecturers = lecturers.filter(
                models.Q(faculty__code__iexact=f_clean) |
                models.Q(assigned_courses__faculty__code__iexact=f_clean) |
                models.Q(assigned_course_units__course__faculty__code__iexact=f_clean)
            ).distinct()

    if course_param and str(course_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
        c_clean = str(course_param).strip()
        if c_clean.isdigit():
            c_id = int(c_clean)
            lecturers = lecturers.filter(
                models.Q(assigned_courses__id=c_id) |
                models.Q(assigned_course_units__course_id=c_id) |
                models.Q(created_exams__course_id=c_id) |
                models.Q(created_exams__course_unit__course_id=c_id) |
                models.Q(created_exams__additional_courses__id=c_id) |
                models.Q(created_tests__course_id=c_id) |
                models.Q(created_tests__course_unit__course_id=c_id) |
                models.Q(created_tests__additional_courses__id=c_id)
            ).distinct()
        else:
            lecturers = lecturers.filter(
                models.Q(assigned_courses__code__iexact=c_clean) |
                models.Q(assigned_course_units__course__code__iexact=c_clean) |
                models.Q(created_exams__course__code__iexact=c_clean) |
                models.Q(created_exams__course_unit__course__code__iexact=c_clean) |
                models.Q(created_exams__additional_courses__code__iexact=c_clean) |
                models.Q(created_tests__course__code__iexact=c_clean) |
                models.Q(created_tests__course_unit__course__code__iexact=c_clean) |
                models.Q(created_tests__additional_courses__code__iexact=c_clean)
            ).distinct()

    lecturer_data = []
    both_set_count = 0
    exam_set_count = 0
    test_set_count = 0
    neither_set_count = 0

    for lec in lecturers.select_related('faculty').prefetch_related('assigned_courses', 'assigned_courses__faculty', 'assigned_course_units', 'assigned_course_units__course', 'assigned_course_units__course__faculty'):
        assigned_units = list(lec.assigned_course_units.all())
        assigned_courses = list(lec.assigned_courses.all())

        # Collect all unique courses taught or assigned to this lecturer
        courses_dict = {c.id: c for c in assigned_courses}
        for u in assigned_units:
            if u.course and u.course.id not in courses_dict:
                courses_dict[u.course.id] = u.course
        all_lec_courses = list(courses_dict.values())

        lec_fac = lec.faculty.name if lec.faculty else (all_lec_courses[0].faculty.name if all_lec_courses and all_lec_courses[0].faculty else 'Clarke International University')
        lec_fac_code = lec.faculty.code if lec.faculty else (all_lec_courses[0].faculty.code if all_lec_courses and all_lec_courses[0].faculty else 'CIU')
        faculties_list = list(dict.fromkeys([c.faculty.name for c in all_lec_courses if c.faculty] + ([lec.faculty.name] if lec.faculty else []))) or [lec_fac]

        # Exams and tests created by this lecturer
        exams_qs = Exam.objects.filter(lecturer=lec)
        tests_qs = Test.objects.filter(lecturer=lec)
        
        if academic_year_param and str(academic_year_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            exams_qs = exams_qs.filter(models.Q(academic_year__iexact=academic_year_param) | models.Q(academic_year='All') | models.Q(academic_year__isnull=True))
            tests_qs = tests_qs.filter(models.Q(academic_year__iexact=academic_year_param) | models.Q(academic_year='All') | models.Q(academic_year__isnull=True))
        if semester_param and str(semester_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            if str(semester_param).strip().isdigit() and int(semester_param) > 0:
                s_int = int(semester_param)
                exams_qs = exams_qs.filter(models.Q(semester=s_int) | models.Q(semester=0))
                tests_qs = tests_qs.filter(models.Q(semester=s_int) | models.Q(semester=0))

        if course_param and str(course_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            c_clean_sub = str(course_param).strip()
            if c_clean_sub.isdigit():
                c_id_sub = int(c_clean_sub)
                exams_qs = exams_qs.filter(models.Q(course_id=c_id_sub) | models.Q(course_unit__course_id=c_id_sub) | models.Q(additional_courses__id=c_id_sub))
                tests_qs = tests_qs.filter(models.Q(course_id=c_id_sub) | models.Q(course_unit__course_id=c_id_sub) | models.Q(additional_courses__id=c_id_sub))
            else:
                exams_qs = exams_qs.filter(models.Q(course__code__iexact=c_clean_sub) | models.Q(course_unit__course__code__iexact=c_clean_sub) | models.Q(additional_courses__code__iexact=c_clean_sub))
                tests_qs = tests_qs.filter(models.Q(course__code__iexact=c_clean_sub) | models.Q(course_unit__course__code__iexact=c_clean_sub) | models.Q(additional_courses__code__iexact=c_clean_sub))

        ex_count = exams_qs.count()
        ts_count = tests_qs.count()
        has_exams = ex_count > 0
        has_tests = ts_count > 0
        has_both = has_exams and has_tests
        has_neither = not has_exams and not has_tests

        if has_both:
            both_set_count += 1
            status_val = 'BOTH_SET'
            status_display = 'Compliant (Set Both Exams & Tests)'
        elif has_exams and not has_tests:
            exam_set_count += 1
            status_val = 'EXAM_ONLY'
            status_display = 'Exams Set Only (Missing Tests)'
        elif has_tests and not has_exams:
            test_set_count += 1
            status_val = 'TEST_ONLY'
            status_display = 'Tests Set Only (Missing Exams)'
        else:
            neither_set_count += 1
            status_val = 'NEITHER_SET'
            status_display = 'Pending Setting (Neither Exam Nor Test Set)'

        # Find unit-level gaps
        exam_unit_ids = set(exams_qs.filter(course_unit__isnull=False).values_list('course_unit_id', flat=True))
        test_unit_ids = set(tests_qs.filter(course_unit__isnull=False).values_list('course_unit_id', flat=True))

        pending_exam_units = [u.code for u in assigned_units if u.id not in exam_unit_ids]
        pending_test_units = [u.code for u in assigned_units if u.id not in test_unit_ids]

        # Compute Student Performance on Exams (strictly over graded attempts against each exam's pass_mark)
        exam_attempts = ExamAttempt.objects.filter(exam__in=exams_qs, completed_at__isnull=False)
        graded_exam_attempts = exam_attempts.filter(is_graded=True)
        ex_agg = graded_exam_attempts.aggregate(
            total=models.Count('id'),
            avg=models.Avg('score'),
            passed=models.Count('id', filter=models.Q(score__gte=models.F('exam__pass_mark')))
        )
        ex_att_count = exam_attempts.count()
        ex_graded_count = ex_agg['total'] or 0
        ex_passed_count = ex_agg['passed'] or 0
        ex_failed_count = max(0, ex_graded_count - ex_passed_count)
        ex_avg_score = round(float(ex_agg['avg'] or 0.0), 1)
        ex_pass_rate = round((ex_passed_count / ex_graded_count) * 100, 1) if ex_graded_count > 0 else 0.0

        # Compute Student Performance on Tests (strictly over graded attempts against each test's pass_mark)
        test_attempts = TestAttempt.objects.filter(test__in=tests_qs, completed_at__isnull=False)
        graded_test_attempts = test_attempts.filter(is_graded=True)
        ts_agg = graded_test_attempts.aggregate(
            total=models.Count('id'),
            avg=models.Avg('score'),
            passed=models.Count('id', filter=models.Q(score__gte=models.F('test__pass_mark')))
        )
        ts_att_count = test_attempts.count()
        ts_graded_count = ts_agg['total'] or 0
        ts_passed_count = ts_agg['passed'] or 0
        ts_failed_count = max(0, ts_graded_count - ts_passed_count)
        ts_avg_score = round(float(ts_agg['avg'] or 0.0), 1)
        ts_pass_rate = round((ts_passed_count / ts_graded_count) * 100, 1) if ts_graded_count > 0 else 0.0

        # Compute Combined / Overall Student Performance
        total_student_submissions = ex_att_count + ts_att_count
        total_graded_submissions = ex_graded_count + ts_graded_count
        total_passed_count = ex_passed_count + ts_passed_count
        overall_pass_rate = round((total_passed_count / total_graded_submissions) * 100, 1) if total_graded_submissions > 0 else 0.0
        if total_graded_submissions > 0:
            overall_avg_score = round(((ex_avg_score * ex_graded_count) + (ts_avg_score * ts_graded_count)) / total_graded_submissions, 1)
        else:
            overall_avg_score = 0.0

        # Compute Course-by-Course Breakdown for Lecturer
        course_performance = []
        for c in all_lec_courses:
            c_exams = exams_qs.filter(models.Q(course=c) | models.Q(course_unit__course=c) | models.Q(additional_courses=c)).distinct()
            c_tests = tests_qs.filter(models.Q(course=c) | models.Q(course_unit__course=c) | models.Q(additional_courses=c)).distinct()

            c_ex_attempts = ExamAttempt.objects.filter(exam__in=c_exams, completed_at__isnull=False)
            c_ex_agg = c_ex_attempts.filter(is_graded=True).aggregate(
                total=models.Count('id'),
                avg=models.Avg('score'),
                passed=models.Count('id', filter=models.Q(score__gte=models.F('exam__pass_mark')))
            )
            c_ex_total = c_ex_attempts.count()
            c_ex_graded = c_ex_agg['total'] or 0
            c_ex_passed = c_ex_agg['passed'] or 0
            c_ex_avg = round(float(c_ex_agg['avg'] or 0.0), 1)
            c_ex_pass_rate = round((c_ex_passed / c_ex_graded) * 100, 1) if c_ex_graded > 0 else 0.0

            c_ts_attempts = TestAttempt.objects.filter(test__in=c_tests, completed_at__isnull=False)
            c_ts_agg = c_ts_attempts.filter(is_graded=True).aggregate(
                total=models.Count('id'),
                avg=models.Avg('score'),
                passed=models.Count('id', filter=models.Q(score__gte=models.F('test__pass_mark')))
            )
            c_ts_total = c_ts_attempts.count()
            c_ts_graded = c_ts_agg['total'] or 0
            c_ts_passed = c_ts_agg['passed'] or 0
            c_ts_avg = round(float(c_ts_agg['avg'] or 0.0), 1)
            c_ts_pass_rate = round((c_ts_passed / c_ts_graded) * 100, 1) if c_ts_graded > 0 else 0.0

            c_sub_total = c_ex_total + c_ts_total
            c_graded_total = c_ex_graded + c_ts_graded
            c_passed_total = c_ex_passed + c_ts_passed
            c_overall_pass_rate = round((c_passed_total / c_graded_total) * 100, 1) if c_graded_total > 0 else 0.0
            c_overall_avg = round(((c_ex_avg * c_ex_graded) + (c_ts_avg * c_ts_graded)) / c_graded_total, 1) if c_graded_total > 0 else 0.0

            c_units = [u.code for u in assigned_units if u.course_id == c.id]

            course_performance.append({
                'course_id': c.id,
                'course_code': c.code,
                'course_name': c.name,
                'faculty_name': c.faculty.name if c.faculty else lec_fac,
                'faculty_code': c.faculty.code if c.faculty else lec_fac_code,
                'assigned_units': c_units,
                'exams_set': c_exams.count(),
                'tests_set': c_tests.count(),
                'exam_submissions': c_ex_total,
                'exam_avg_score': c_ex_avg,
                'exam_pass_rate': c_ex_pass_rate,
                'exam_passed_count': c_ex_passed,
                'exam_failed_count': max(0, c_ex_graded - c_ex_passed),
                'test_submissions': c_ts_total,
                'test_avg_score': c_ts_avg,
                'test_pass_rate': c_ts_pass_rate,
                'test_passed_count': c_ts_passed,
                'test_failed_count': max(0, c_ts_graded - c_ts_passed),
                'total_submissions': c_sub_total,
                'overall_avg_score': c_overall_avg,
                'overall_pass_rate': c_overall_pass_rate,
                'passed_count': c_passed_total,
                'failed_count': max(0, c_sub_total - c_passed_total),
            })

        missing_list = []
        if not has_exams:
            missing_list.append("Exam Paper Not Set")
        if not has_tests:
            missing_list.append("Continuous Test Not Set")
        for u_code in pending_exam_units:
            missing_list.append(f"Exam missing for unit {u_code}")
        for u_code in pending_test_units:
            missing_list.append(f"Test missing for unit {u_code}")

        lecturer_data.append({
            'id': lec.id,
            'name': lec.get_full_name() or lec.username,
            'username': lec.username,
            'email': lec.email or 'N/A',
            'faculty_name': lec_fac,
            'faculty_code': lec_fac_code,
            'faculties': faculties_list,
            'courses': [f"{c.code} - {c.name}" for c in all_lec_courses],
            'course_codes': [c.code for c in all_lec_courses],
            'assigned_courses_count': len(all_lec_courses),
            'assigned_course_units_count': len(assigned_units),
            'assigned_course_units': [{'id': u.id, 'code': u.code, 'name': u.name, 'course_code': u.course.code if u.course else ''} for u in assigned_units],
            'course_units': [f"{u.code}: {u.name}" for u in assigned_units],
            # Setting counts
            'exams_set_count': ex_count,
            'exam_count': ex_count,
            'tests_set_count': ts_count,
            'test_count': ts_count,
            'total_assessments_set': ex_count + ts_count,
            # Compliance Flags
            'has_set_exams': has_exams,
            'has_set_exam': has_exams,
            'has_set_tests': has_tests,
            'has_set_test': has_tests,
            'has_set_both': has_both,
            'is_compliant': has_both,
            'has_set_neither': has_neither,
            'compliance_status': status_val,
            'compliance_status_display': status_display,
            'missing': missing_list,
            'pending_exam_units': pending_exam_units,
            'pending_test_units': pending_test_units,
            # Student Performance Metrics (Exam)
            'exam_student_submissions': ex_att_count,
            'exam_submissions': ex_att_count,
            'exam_avg_score': ex_avg_score,
            'exam_pass_rate': ex_pass_rate,
            'exam_passed_count': ex_passed_count,
            'exam_failed_count': ex_failed_count,
            # Student Performance Metrics (Test)
            'test_student_submissions': ts_att_count,
            'test_submissions': ts_att_count,
            'test_avg_score': ts_avg_score,
            'test_pass_rate': ts_pass_rate,
            'test_passed_count': ts_passed_count,
            'test_failed_count': ts_failed_count,
            # Student Performance Metrics (Overall)
            'total_student_submissions': total_student_submissions,
            'total_submissions': total_student_submissions,
            'overall_avg_score': overall_avg_score,
            'overall_pass_rate': overall_pass_rate,
            'overall_passed_count': total_passed_count,
            'overall_failed_count': max(0, total_student_submissions - total_passed_count),
            # Detailed Course-by-Course Performance Breakdown
            'course_breakdown': course_performance,
            'course_performance': course_performance,
        })

    total_lecturers = len(lecturers)
    exam_missing_count = total_lecturers - (both_set_count + exam_set_count)
    test_missing_count = total_lecturers - (both_set_count + test_set_count)
    compliance_rate = round((both_set_count / total_lecturers * 100), 1) if total_lecturers > 0 else 0.0

    all_total_sub = sum(l['total_student_submissions'] for l in lecturer_data)
    all_total_passed = sum(l['overall_passed_count'] for l in lecturer_data)
    all_overall_pass_rate = round((all_total_passed / all_total_sub) * 100, 1) if all_total_sub > 0 else 0.0
    all_overall_avg = round(sum(l['overall_avg_score'] * l['total_student_submissions'] for l in lecturer_data) / all_total_sub, 1) if all_total_sub > 0 else 0.0

    return {
        'summary': {
            'total_lecturers': total_lecturers,
            'both_set_count': both_set_count,
            'exam_set_count': both_set_count + exam_set_count,
            'exam_missing_count': max(0, exam_missing_count),
            'test_set_count': both_set_count + test_set_count,
            'test_missing_count': max(0, test_missing_count),
            'neither_set_count': neither_set_count,
            'compliance_rate_pct': compliance_rate,
            'total_exam_submissions': sum(l['exam_student_submissions'] for l in lecturer_data),
            'total_test_submissions': sum(l['test_student_submissions'] for l in lecturer_data),
            'total_student_submissions': all_total_sub,
            'overall_student_pass_rate': all_overall_pass_rate,
            'overall_student_avg_score': all_overall_avg,
        },
        'lecturers': lecturer_data
    }

# Helper function to compute comprehensive academic analytics per course, course unit, and faculty
def compute_academic_reports_analytics(user, faculty_param=None, course_param=None, semester_param=None, acad_param=None, course_unit_param=None, clearance_param=None, preloaded_exams_data=None, preloaded_tests_data=None, assessment_type_param=None):
    """
    Computes comprehensive academic performance, test analytics, clearance status,
    cleared non-attempting students, and submissions hierarchy.
    Properly scoped for:
    - Lecturers (restricted to assigned courses & course units)
    - Deans & Faculty Secretaries (restricted to assigned faculties & courses)
    - Executives (VC, DVC, Registrar) & Admins (entire university with filter capability)
    """
    if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
        assigned_facs = get_user_assigned_faculties(user)
        courses_qs = Course.objects.filter(faculty__in=assigned_facs).select_related('faculty').distinct()
        course_units_qs = CourseUnit.objects.filter(course__faculty__in=assigned_facs).select_related('course', 'course__faculty').distinct()
        student_qs = User.objects.filter(role='student').filter(
            models.Q(faculty__in=assigned_facs) |
            models.Q(assigned_courses__in=courses_qs) |
            models.Q(course_applications__course__in=courses_qs, course_applications__status='approved')
        ).distinct()
    elif user.role == 'lecturer':
        assigned_facs = get_user_assigned_faculties(user)
        courses_qs = get_user_scoped_courses(user).select_related('faculty').distinct()
        course_units_qs = get_user_scoped_course_units(user).select_related('course', 'course__faculty').distinct()
        student_qs = User.objects.filter(role='student').filter(
            models.Q(assigned_courses__in=courses_qs) |
            models.Q(course__in=courses_qs) |
            models.Q(course_applications__course__in=courses_qs, course_applications__status='approved')
        ).distinct()
    else:
        assigned_facs = Faculty.objects.all()
        courses_qs = Course.objects.all().select_related('faculty')
        course_units_qs = CourseUnit.objects.all().select_related('course', 'course__faculty')
        student_qs = User.objects.filter(role='student')

    if faculty_param and str(faculty_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
        f_clean = str(faculty_param).strip()
        if f_clean.isdigit():
            f_id = int(f_clean)
            assigned_facs = assigned_facs.filter(id=f_id)
            courses_qs = courses_qs.filter(faculty_id=f_id)
            course_units_qs = course_units_qs.filter(course__faculty_id=f_id)
            student_qs = student_qs.filter(faculty_id=f_id)
        else:
            assigned_facs = assigned_facs.filter(code__iexact=f_clean)
            courses_qs = courses_qs.filter(faculty__code__iexact=f_clean)
            course_units_qs = course_units_qs.filter(course__faculty__code__iexact=f_clean)
            student_qs = student_qs.filter(faculty__code__iexact=f_clean)

    if course_param and str(course_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
        c_clean = str(course_param).strip()
        if c_clean.isdigit():
            c_id = int(c_clean)
            courses_qs = courses_qs.filter(id=c_id)
            course_units_qs = course_units_qs.filter(course_id=c_id)
            student_qs = student_qs.filter(
                models.Q(assigned_courses__id=c_id) |
                models.Q(course_applications__course_id=c_id, course_applications__status='approved')
            ).distinct()
        else:
            courses_qs = courses_qs.filter(code__iexact=c_clean)
            course_units_qs = course_units_qs.filter(course__code__iexact=c_clean)
            student_qs = student_qs.filter(
                models.Q(assigned_courses__code__iexact=c_clean) |
                models.Q(course_applications__course__code__iexact=c_clean, course_applications__status='approved')
            ).distinct()

    if course_unit_param and str(course_unit_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
        u_clean = str(course_unit_param).strip()
        if u_clean.isdigit():
            course_units_qs = course_units_qs.filter(id=int(u_clean))
        else:
            course_units_qs = course_units_qs.filter(models.Q(code__iexact=u_clean) | models.Q(name__icontains=u_clean))

    if semester_param and str(semester_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
        s_clean = str(semester_param).strip()
        if s_clean.isdigit() and int(s_clean) > 0:
            course_units_qs = course_units_qs.filter(semester=int(s_clean))

    # Preload clearance data safely (using passed preloaded payloads when available to prevent duplicate API latency)
    acad_effective = acad_param if (acad_param and str(acad_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']) else '2026/2027'
    sem_effective = semester_param if (semester_param and str(semester_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']) else '1'
    exams_data = preloaded_exams_data if preloaded_exams_data is not None else fetch_external_cleared_students(examtype='EXAMS', acad=acad_effective, sem=sem_effective)
    tests_data = preloaded_tests_data if preloaded_tests_data is not None else fetch_external_cleared_students(examtype='TESTS', acad=acad_effective, sem=sem_effective)

    def _to_lookup_set(records):
        s = set()
        if isinstance(records, list):
            for item in records:
                if isinstance(item, dict):
                    for v in item.values():
                        if v and isinstance(v, str):
                            s.add(v.strip().upper())
                elif isinstance(item, str):
                    s.add(item.strip().upper())
        return s

    api_exam_set = _to_lookup_set(exams_data)
    api_test_set = _to_lookup_set(tests_data)

    now = timezone.now()
    active_temps = TemporaryClearance.objects.filter(
        is_active=True, valid_from__lte=now, expires_at__gte=now
    ).values('student_id', 'clearance_type')

    temp_map = {}
    for tc in active_temps:
        temp_map.setdefault(tc['student_id'], set()).add(tc['clearance_type'])

    students_100_set = set()
    students_50_set = set()
    student_dict = {}

    for s in student_qs.values('id', 'first_name', 'last_name', 'username', 'reg_number', 'email', 'phone', 'tuition_paid_percentage', 'faculty_id'):
        sid = s['id']
        reg = (s['reg_number'] or '').strip().upper()
        uname = (s['username'] or '').strip().upper()
        email = (s['email'] or '').strip().upper()
        pct = float(s['tuition_paid_percentage'] or 0.0)
        full_name = f"{s['first_name']} {s['last_name']}".strip() or s['username']

        t_types = temp_map.get(sid, set())
        is_temp_ex = ('both' in t_types) or ('exams' in t_types)
        is_temp_ts = ('both' in t_types) or ('tests' in t_types)

        is_api_ex = bool((reg and reg in api_exam_set) or (uname and uname in api_exam_set) or (email and email in api_exam_set))
        is_api_ts = bool((reg and reg in api_test_set) or (uname and uname in api_test_set) or (email and email in api_test_set))

        is_exam_cleared = is_temp_ex or is_api_ex or (pct >= 100.0)
        is_test_cleared = is_temp_ts or is_temp_ex or is_api_ts or is_api_ex or (pct >= 50.0)

        if is_exam_cleared:
            students_100_set.add(sid)
        elif is_test_cleared:
            students_50_set.add(sid)

        student_dict[sid] = {
            'id': sid,
            'name': full_name,
            'username': s['username'],
            'reg_number': s['reg_number'] or f'2026SOBAT-A{sid:03d}',
            'email': s['email'] or f"{s['username']}@student.ciu.ac.ug",
            'phone': s['phone'] or '',
            'tuition_percentage': pct,
            'faculty_id': s['faculty_id']
        }

    # Student course mappings
    student_courses_map = collections.defaultdict(set)
    course_students_map = collections.defaultdict(set)
    faculty_students_map = collections.defaultdict(set)

    for uid, cid in User.assigned_courses.through.objects.filter(user__in=student_qs).values_list('user_id', 'course_id'):
        student_courses_map[uid].add(cid)
        course_students_map[cid].add(uid)

    for uid, cid in Application.objects.filter(student__in=student_qs, status='approved').values_list('student_id', 'course_id'):
        student_courses_map[uid].add(cid)
        course_students_map[cid].add(uid)

    for uid, fid in student_qs.filter(faculty_id__isnull=False).values_list('id', 'faculty_id'):
        faculty_students_map[fid].add(uid)

    for c in courses_qs:
        if not course_students_map[c.id] and c.faculty_id in faculty_students_map:
            fac_students = faculty_students_map[c.faculty_id]
            course_students_map[c.id].update(fac_students)
            for uid in fac_students:
                student_courses_map[uid].add(c.id)

    # Test attempts indexing
    test_attempts_qs = TestAttempt.objects.filter(test__course__in=courses_qs).select_related('test', 'test__course', 'test__course_unit')
    if course_unit_param and str(course_unit_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
        test_attempts_qs = test_attempts_qs.filter(test__course_unit__in=course_units_qs)
    if semester_param and str(semester_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
        s_clean = str(semester_param).strip()
        if s_clean.isdigit() and int(s_clean) > 0:
            test_attempts_qs = test_attempts_qs.filter(test__semester=int(s_clean))

    course_test_attempts_students = collections.defaultdict(set)
    course_test_completed_students = collections.defaultdict(set)
    unit_test_attempts_students = collections.defaultdict(set)
    unit_test_completed_students = collections.defaultdict(set)
    faculty_test_attempts_students = collections.defaultdict(set)
    faculty_test_completed_students = collections.defaultdict(set)

    course_test_scores = collections.defaultdict(list)
    unit_test_scores = collections.defaultdict(list)
    faculty_test_scores = collections.defaultdict(list)

    course_test_passed = collections.defaultdict(int)
    unit_test_passed = collections.defaultdict(int)
    faculty_test_passed = collections.defaultdict(int)

    course_test_attempt_count = collections.defaultdict(int)
    unit_test_attempt_count = collections.defaultdict(int)
    faculty_test_attempt_count = collections.defaultdict(int)

    grade_counts = {'distinction': 0, 'credit': 0, 'pass': 0, 'fail': 0}

    for att in test_attempts_qs:
        if not att.test:
            continue
        cid = att.test.course_id
        if not cid:
            continue
        uid = att.test.course_unit_id
        fid = att.test.course.faculty_id if att.test.course else None
        sid = att.student_id

        course_students_map[cid].add(sid)
        student_courses_map[sid].add(cid)

        course_test_attempt_count[cid] += 1
        course_test_attempts_students[cid].add(sid)
        if uid:
            unit_test_attempt_count[uid] += 1
            unit_test_attempts_students[uid].add(sid)
        if fid:
            faculty_test_attempt_count[fid] += 1
            faculty_test_attempts_students[fid].add(sid)

        if att.completed_at:
            sc = float(att.score or 0.0)
            t_pm = float(att.test.pass_mark if (att.test and att.test.pass_mark is not None) else (att.test.pass_percentage if (att.test and att.test.pass_percentage is not None) else 0.0))
            is_t_passed = bool(att.is_graded and sc >= t_pm)
            course_test_completed_students[cid].add(sid)
            if att.is_graded:
                course_test_scores[cid].append(sc)
                if is_t_passed:
                    course_test_passed[cid] += 1

            if uid:
                unit_test_completed_students[uid].add(sid)
                if att.is_graded:
                    unit_test_scores[uid].append(sc)
                    if is_t_passed:
                        unit_test_passed[uid] += 1

            if fid:
                faculty_test_completed_students[fid].add(sid)
                if att.is_graded:
                    faculty_test_scores[fid].append(sc)
                    if is_t_passed:
                        faculty_test_passed[fid] += 1

            if att.is_graded:
                if sc >= 80.0 and is_t_passed:
                    grade_counts['distinction'] += 1
                elif sc >= 65.0 and is_t_passed:
                    grade_counts['credit'] += 1
                elif is_t_passed:
                    grade_counts['pass'] += 1
                else:
                    grade_counts['fail'] += 1

    # Exam attempts indexing
    exam_attempts_qs = ExamAttempt.objects.filter(exam__course__in=courses_qs, completed_at__isnull=False).select_related(
        'student', 'exam', 'exam__course', 'exam__course_unit', 'exam__course__faculty'
    ).order_by('-completed_at')
    if course_unit_param and str(course_unit_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
        exam_attempts_qs = exam_attempts_qs.filter(exam__course_unit__in=course_units_qs)
    if semester_param and str(semester_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
        s_clean = str(semester_param).strip()
        if s_clean.isdigit() and int(s_clean) > 0:
            exam_attempts_qs = exam_attempts_qs.filter(exam__semester=int(s_clean))

    for att in exam_attempts_qs:
        if not att.is_graded:
            continue
        sc = float(att.score or 0.0)
        e_pm = float(att.exam.pass_mark) if (att.exam and att.exam.pass_mark is not None) else 0.0
        is_e_passed = bool(sc >= e_pm)
        if sc >= 80.0 and is_e_passed:
            grade_counts['distinction'] += 1
        elif sc >= 65.0 and is_e_passed:
            grade_counts['credit'] += 1
        elif is_e_passed:
            grade_counts['pass'] += 1
        else:
            grade_counts['fail'] += 1

    # Build Course Test Analytics
    course_test_analytics = []
    cleared_non_attempting_students = []
    seen_cleared = set()

    for c in courses_qs:
        enrolled_ids = course_students_map.get(c.id, set())
        attempted_ids = course_test_attempts_students.get(c.id, set())
        completed_ids = course_test_completed_students.get(c.id, set())
        not_attempted_ids = enrolled_ids - attempted_ids

        c_100_not_att = [sid for sid in not_attempted_ids if sid in students_100_set]
        c_50_not_att = [sid for sid in not_attempted_ids if sid in students_50_set]
        c_cleared_total_not_att = len(c_100_not_att) + len(c_50_not_att)

        for sid in not_attempted_ids:
            is_100 = sid in students_100_set
            is_50 = sid in students_50_set
            if is_100 or is_50:
                if clearance_param and str(clearance_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
                    cl_clean = str(clearance_param).strip()
                    if cl_clean == '100' and not is_100:
                        continue
                    elif cl_clean == '50' and not is_50:
                        continue
                key = (sid, c.id)
                if key not in seen_cleared:
                    seen_cleared.add(key)
                    s_info = student_dict.get(sid)
                    if s_info:
                        cleared_non_attempting_students.append({
                            'student_id': sid,
                            'student_name': s_info['name'],
                            'username': s_info['username'],
                            'reg_number': s_info['reg_number'],
                            'email': s_info['email'],
                            'phone': s_info['phone'],
                            'faculty_id': c.faculty_id,
                            'faculty_name': c.faculty.name if c.faculty else '',
                            'faculty_code': c.faculty.code if c.faculty else '',
                            'course_id': c.id,
                            'course_name': c.name,
                            'course_code': c.code,
                            'clearance_level': '100% Full (Exams & Tests)' if is_100 else '50% Partial (Tests Only)',
                            'tuition_paid_percentage': s_info['tuition_percentage'],
                        })

        c_scores = course_test_scores.get(c.id, [])
        avg_score = round(sum(c_scores) / len(c_scores), 1) if c_scores else 0.0
        c_completed_count = len(c_scores)
        pass_rate = round((course_test_passed.get(c.id, 0) / c_completed_count) * 100, 1) if c_completed_count else 0.0

        c_units_data = []
        for u in course_units_qs.filter(course=c):
            u_enrolled_ids = enrolled_ids
            u_attempted_ids = unit_test_attempts_students.get(u.id, set())
            u_completed_ids = unit_test_completed_students.get(u.id, set())
            u_not_att_ids = u_enrolled_ids - u_attempted_ids

            u_100_not_att = [sid for sid in u_not_att_ids if sid in students_100_set]
            u_50_not_att = [sid for sid in u_not_att_ids if sid in students_50_set]
            u_cleared_not_att = len(u_100_not_att) + len(u_50_not_att)

            u_scores = unit_test_scores.get(u.id, [])
            u_avg = round(sum(u_scores) / len(u_scores), 1) if u_scores else 0.0
            u_comp_count = len(u_scores)
            u_pass_rate = round((unit_test_passed.get(u.id, 0) / u_comp_count) * 100, 1) if u_comp_count else 0.0

            c_units_data.append({
                'unit_id': u.id,
                'unit_name': u.name,
                'unit_code': u.code,
                'year_of_study': u.year_of_study,
                'semester': u.semester,
                'enrolled_students_count': len(u_enrolled_ids),
                'attempted_students_count': len(u_attempted_ids),
                'completed_students_count': len(u_completed_ids),
                'not_attempted_students_count': len(u_not_att_ids),
                'cleared_100_not_attempted_count': len(u_100_not_att),
                'cleared_50_not_attempted_count': len(u_50_not_att),
                'cleared_total_not_attempted_count': u_cleared_not_att,
                'total_test_attempts': unit_test_attempt_count.get(u.id, 0),
                'total_test_completions': u_comp_count,
                'avg_test_score': u_avg,
                'test_pass_rate': u_pass_rate,
            })

        course_test_analytics.append({
            'course_id': c.id,
            'course_name': c.name,
            'course_code': c.code,
            'faculty_id': c.faculty_id,
            'faculty_name': c.faculty.name if c.faculty else '',
            'faculty_code': c.faculty.code if c.faculty else '',
            'enrolled_students_count': len(enrolled_ids),
            'attempted_students_count': len(attempted_ids),
            'completed_students_count': len(completed_ids),
            'not_attempted_students_count': len(not_attempted_ids),
            'cleared_100_not_attempted_count': len(c_100_not_att),
            'cleared_50_not_attempted_count': len(c_50_not_att),
            'cleared_total_not_attempted_count': c_cleared_total_not_att,
            'total_test_attempts': course_test_attempt_count.get(c.id, 0),
            'total_test_completions': c_completed_count,
            'avg_test_score': avg_score,
            'test_pass_rate': pass_rate,
            'units': c_units_data,
        })

    # Faculty Test Analytics
    faculty_test_analytics = []
    for fac in assigned_facs:
        fac_enrolled = faculty_students_map.get(fac.id, set())
        fac_attempted = faculty_test_attempts_students.get(fac.id, set())
        fac_completed = faculty_test_completed_students.get(fac.id, set())
        fac_not_att = fac_enrolled - fac_attempted

        fac_100_not_att = [sid for sid in fac_not_att if sid in students_100_set]
        fac_50_not_att = [sid for sid in fac_not_att if sid in students_50_set]

        fac_scores = faculty_test_scores.get(fac.id, [])
        fac_avg = round(sum(fac_scores) / len(fac_scores), 1) if fac_scores else 0.0
        fac_comp_count = len(fac_scores)
        fac_pass_rate = round((faculty_test_passed.get(fac.id, 0) / fac_comp_count) * 100, 1) if fac_comp_count else 0.0

        faculty_test_analytics.append({
            'faculty_id': fac.id,
            'faculty_name': fac.name,
            'faculty_code': fac.code,
            'enrolled_students_count': len(fac_enrolled),
            'attempted_students_count': len(fac_attempted),
            'completed_students_count': len(fac_completed),
            'not_attempted_students_count': len(fac_not_att),
            'cleared_100_not_attempted_count': len(fac_100_not_att),
            'cleared_50_not_attempted_count': len(fac_50_not_att),
            'cleared_total_not_attempted_count': len(fac_100_not_att) + len(fac_50_not_att),
            'total_test_attempts': faculty_test_attempt_count.get(fac.id, 0),
            'total_test_completions': fac_comp_count,
            'avg_test_score': fac_avg,
            'test_pass_rate': fac_pass_rate,
            'total_courses': courses_qs.filter(faculty=fac).count(),
        })

    # Submissions Hierarchy: Faculty -> Course -> Course Unit -> Submissions
    fac_map = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(list)))
    fac_meta = {}
    course_meta = {}
    unit_meta = {}

    include_exams = assessment_type_param != 'tests'
    include_tests = assessment_type_param != 'exams'

    if include_exams:
        for att in exam_attempts_qs:
            ex = att.exam
            if not ex:
                continue
            c = ex.course
            u = ex.course_unit
            fac = c.faculty if c else None
            fid = fac.id if fac else 0
            cid = c.id if c else 0
            uid = u.id if u else 0

            if fac:
                fac_meta[fid] = {'id': fid, 'name': fac.name, 'code': fac.code}
            if c:
                course_meta[cid] = {'id': cid, 'name': c.name, 'code': c.code, 'faculty_id': fid}
            if u:
                unit_meta[uid] = {'id': uid, 'name': u.name, 'code': u.code, 'course_id': cid}

            st = att.student
            st_name = (st.get_full_name() or st.username) if st else 'Unknown Student'
            st_reg = (getattr(st, 'reg_number', None) or getattr(st, 'registration_number', None) or (st.username if st else 'N/A'))
            st_email = st.email if st else ''
            sc = float(att.score or 0.0)
            ex_pm = float(ex.pass_mark) if ex.pass_mark is not None else 0.0
            ex_passed = bool(sc >= ex_pm) if att.is_graded else None

            fac_map[fid][cid][uid].append({
                'id': att.id,
                'attempt_id': att.id,
                'type': 'exam',
                'paper_id': ex.id,
                'paper_title': ex.title,
                'student_id': att.student_id or 0,
                'student_name': st_name,
                'student_reg_number': st_reg,
                'student_email': st_email,
                'score': sc,
                'pass_mark': ex_pm,
                'is_graded': bool(att.is_graded),
                'passed': ex_passed,
                'completed_at': att.completed_at.isoformat() if att.completed_at else None,
                'submission_type': getattr(att, 'submission_type', 'manual'),
                'auto_submitted_reason': getattr(att, 'auto_submitted_reason', None),
                'tab_switches_count': getattr(att, 'tab_switches_count', 0),
                'course_id': cid,
                'course_code': c.code if c else '',
                'course_name': c.name if c else '',
                'course_unit_id': uid,
                'course_unit_code': u.code if u else 'GENERAL',
                'course_unit_name': u.name if u else 'Final Exam Assessment',
                'faculty_id': fid,
                'faculty_code': fac.code if fac else 'CIU',
                'faculty_name': fac.name if fac else 'Clarke International University'
            })

    if include_tests:
        for att in test_attempts_qs.filter(completed_at__isnull=False).select_related(
            'student', 'test', 'test__course', 'test__course_unit', 'test__course__faculty'
        ).order_by('-completed_at'):
            ts = att.test
            if not ts:
                continue
            c = ts.course
            u = ts.course_unit
            fac = c.faculty if c else None
            fid = fac.id if fac else 0
            cid = c.id if c else 0
            uid = u.id if u else 0

            if fac:
                fac_meta[fid] = {'id': fid, 'name': fac.name, 'code': fac.code}
            if c:
                course_meta[cid] = {'id': cid, 'name': c.name, 'code': c.code, 'faculty_id': fid}
            if u:
                unit_meta[uid] = {'id': uid, 'name': u.name, 'code': u.code, 'course_id': cid}

            st = att.student
            st_name = (st.get_full_name() or st.username) if st else 'Unknown Student'
            st_reg = (getattr(st, 'reg_number', None) or getattr(st, 'registration_number', None) or (st.username if st else 'N/A'))
            st_email = st.email if st else ''
            sc = float(att.score or 0.0)
            ts_pm = float(ts.pass_mark if ts.pass_mark is not None else (ts.pass_percentage if ts.pass_percentage is not None else 0.0))
            ts_passed = bool(sc >= ts_pm) if att.is_graded else None

            fac_map[fid][cid][uid].append({
                'id': att.id,
                'attempt_id': att.id,
                'type': 'test',
                'paper_id': ts.id,
                'paper_title': ts.title,
                'student_id': att.student_id or 0,
                'student_name': st_name,
                'student_reg_number': st_reg,
                'student_email': st_email,
                'score': sc,
                'pass_mark': ts_pm,
                'is_graded': bool(att.is_graded),
                'passed': ts_passed,
                'completed_at': att.completed_at.isoformat() if att.completed_at else None,
                'submission_type': getattr(att, 'submission_type', 'manual'),
                'auto_submitted_reason': getattr(att, 'auto_submitted_reason', None),
                'tab_switches_count': getattr(att, 'tab_switches_count', 0),
                'course_id': cid,
                'course_code': c.code if c else '',
                'course_name': c.name if c else '',
                'course_unit_id': uid,
                'course_unit_code': u.code if u else 'GENERAL',
                'course_unit_name': u.name if u else 'Continuous Test Assessment',
                'faculty_id': fid,
                'faculty_code': fac.code if fac else 'CIU',
                'faculty_name': fac.name if fac else 'Clarke International University'
            })

    submissions_hierarchy = []
    for fid, courses_dict in fac_map.items():
        fac_info = fac_meta.get(fid, {'id': fid, 'name': 'General University Assessments', 'code': 'CIU'})
        c_list = []
        f_total = 0
        for cid, units_dict in courses_dict.items():
            c_info = course_meta.get(cid, {'id': cid, 'name': 'General Course Assessments', 'code': 'CIU-GEN'})
            u_list = []
            c_total = 0
            for uid, subs in units_dict.items():
                u_info = unit_meta.get(uid, {'id': uid, 'name': 'General Assessments', 'code': 'GENERAL'})
                c_total += len(subs)
                u_list.append({
                    'course_unit_id': uid,
                    'course_unit_name': u_info['name'],
                    'course_unit_code': u_info['code'],
                    'total_submissions': len(subs),
                    'exam_submissions_count': len([x for x in subs if x['type'] == 'exam']),
                    'test_submissions_count': len([x for x in subs if x['type'] == 'test']),
                    'submissions': subs
                })
            f_total += c_total
            c_list.append({
                'course_id': cid,
                'course_name': c_info['name'],
                'course_code': c_info['code'],
                'total_submissions': c_total,
                'course_units': u_list
            })
        submissions_hierarchy.append({
            'faculty_id': fid,
            'faculty_name': fac_info['name'],
            'faculty_code': fac_info['code'],
            'total_submissions': f_total,
            'courses': c_list
        })

    # Performance and Clearance Graphs Data (only graded attempts, evaluated strictly against each paper's pass_mark)
    exam_grade_counts = {'distinction': 0, 'credit': 0, 'pass': 0, 'fail': 0}
    for att in exam_attempts_qs:
        if att.completed_at and att.is_graded and att.score is not None:
            sc = float(att.score or 0.0)
            pm = float(att.exam.pass_mark) if (att.exam and att.exam.pass_mark is not None) else 0.0
            is_p = bool(sc >= pm)
            if sc >= 80.0 and is_p: exam_grade_counts['distinction'] += 1
            elif sc >= 65.0 and is_p: exam_grade_counts['credit'] += 1
            elif is_p: exam_grade_counts['pass'] += 1
            else: exam_grade_counts['fail'] += 1

    test_grade_counts = {'distinction': 0, 'credit': 0, 'pass': 0, 'fail': 0}
    for att in test_attempts_qs:
        if att.completed_at and att.is_graded and att.score is not None:
            sc = float(att.score or 0.0)
            pm = float(att.test.pass_mark if (att.test and att.test.pass_mark is not None) else (att.test.pass_percentage if (att.test and att.test.pass_percentage is not None) else 0.0))
            is_p = bool(sc >= pm)
            if sc >= 80.0 and is_p: test_grade_counts['distinction'] += 1
            elif sc >= 65.0 and is_p: test_grade_counts['credit'] += 1
            elif is_p: test_grade_counts['pass'] += 1
            else: test_grade_counts['fail'] += 1

    if assessment_type_param == 'exams':
        active_grade_counts = exam_grade_counts
    elif assessment_type_param == 'tests':
        active_grade_counts = test_grade_counts
    else:
        active_grade_counts = { k: exam_grade_counts[k] + test_grade_counts[k] for k in exam_grade_counts }

    total_graded = sum(active_grade_counts.values())
    total_exam_graded = sum(exam_grade_counts.values())
    total_test_graded = sum(test_grade_counts.values())

    total_students_count = student_qs.count()
    all_attempted_students = set()
    for c in courses_qs:
        all_attempted_students.update(course_test_attempts_students.get(c.id, set()))

    cleared_students_set = students_100_set | students_50_set
    cleared_attempted_count = len(cleared_students_set & all_attempted_students)
    cleared_not_attempted_count = len(cleared_students_set - all_attempted_students)

    all_completed_attempts = []
    if include_tests:
        for att in test_attempts_qs:
            if att.completed_at and att.is_graded and att.score is not None:
                pm = float(att.test.pass_mark if (att.test and att.test.pass_mark is not None) else (att.test.pass_percentage if (att.test and att.test.pass_percentage is not None) else 0.0))
                all_completed_attempts.append(('test', att.completed_at, float(att.score), float(att.score) >= pm))
    if include_exams:
        for att in exam_attempts_qs:
            if att.completed_at and att.is_graded and att.score is not None:
                pm = float(att.exam.pass_mark) if (att.exam and att.exam.pass_mark is not None) else 0.0
                all_completed_attempts.append(('exam', att.completed_at, float(att.score), float(att.score) >= pm))

    all_completed_attempts.sort(key=lambda x: x[1])

    performance_trends = []
    if all_completed_attempts:
        n_chunks = min(5, len(all_completed_attempts))
        chunk_size = max(1, len(all_completed_attempts) // n_chunks)

        for i in range(0, len(all_completed_attempts), chunk_size):
            chunk = all_completed_attempts[i:i + chunk_size]
            if not chunk:
                continue
            idx = len(performance_trends) + 1
            scores = [x[2] for x in chunk]
            passed = [x for x in chunk if x[3]]
            start_date = chunk[0][1].strftime('%d %b')
            end_date = chunk[-1][1].strftime('%d %b')
            date_label = start_date if start_date == end_date else f"{start_date} - {end_date}"
            performance_trends.append({
                'period': f"Phase {idx}",
                'date_range': date_label,
                'avg_score': round(sum(scores) / len(scores), 1),
                'pass_rate': round((len(passed) / len(scores)) * 100, 1),
                'attempts_count': len(chunk),
            })

    clearance_decision = {
        'total_students': total_students_count,
        'cleared_100': len(students_100_set),
        'cleared_50': len(students_50_set),
        'uncleared': max(0, total_students_count - (len(students_100_set) + len(students_50_set))),
        'cleared_100_not_attempted': len([sid for sid in students_100_set if sid not in all_attempted_students]),
        'cleared_50_not_attempted': len([sid for sid in students_50_set if sid not in all_attempted_students]),
        'cleared_attempted': cleared_attempted_count,
        'clearance_rate_pct': round(((len(students_100_set) + len(students_50_set)) / (total_students_count or 1)) * 100, 1),
        'exam_readiness_pct': round((len(students_100_set) / (total_students_count or 1)) * 100, 1),
        'urgent_mobilization_needed': len([sid for sid in students_100_set if sid not in all_attempted_students]),
    }

    performance_and_clearance_graphs = {
        'clearance_distribution': {
            'cleared_100': len(students_100_set),
            'cleared_50': len(students_50_set),
            'below_50': max(0, total_students_count - (len(students_100_set) + len(students_50_set))),
            'cleared_attempted': cleared_attempted_count,
            'cleared_not_attempted': cleared_not_attempted_count,
            'total_students': total_students_count,
        },
        'grade_distribution': {
            'distinction': active_grade_counts['distinction'],
            'distinction_pct': round((active_grade_counts['distinction'] / total_graded) * 100, 1) if total_graded > 0 else 0.0,
            'credit': active_grade_counts['credit'],
            'credit_pct': round((active_grade_counts['credit'] / total_graded) * 100, 1) if total_graded > 0 else 0.0,
            'pass': active_grade_counts['pass'],
            'pass_pct': round((active_grade_counts['pass'] / total_graded) * 100, 1) if total_graded > 0 else 0.0,
            'fail': active_grade_counts['fail'],
            'fail_pct': round((active_grade_counts['fail'] / total_graded) * 100, 1) if total_graded > 0 else 0.0,
            'total_graded': total_graded,
        },
        'exam_grade_distribution': {
            'distinction': exam_grade_counts['distinction'],
            'distinction_pct': round((exam_grade_counts['distinction'] / total_exam_graded) * 100, 1) if total_exam_graded > 0 else 0.0,
            'credit': exam_grade_counts['credit'],
            'credit_pct': round((exam_grade_counts['credit'] / total_exam_graded) * 100, 1) if total_exam_graded > 0 else 0.0,
            'pass': exam_grade_counts['pass'],
            'pass_pct': round((exam_grade_counts['pass'] / total_exam_graded) * 100, 1) if total_exam_graded > 0 else 0.0,
            'fail': exam_grade_counts['fail'],
            'fail_pct': round((exam_grade_counts['fail'] / total_exam_graded) * 100, 1) if total_exam_graded > 0 else 0.0,
            'total_graded': total_exam_graded,
        },
        'test_grade_distribution': {
            'distinction': test_grade_counts['distinction'],
            'distinction_pct': round((test_grade_counts['distinction'] / total_test_graded) * 100, 1) if total_test_graded > 0 else 0.0,
            'credit': test_grade_counts['credit'],
            'credit_pct': round((test_grade_counts['credit'] / total_test_graded) * 100, 1) if total_test_graded > 0 else 0.0,
            'pass': test_grade_counts['pass'],
            'pass_pct': round((test_grade_counts['pass'] / total_test_graded) * 100, 1) if total_test_graded > 0 else 0.0,
            'fail': test_grade_counts['fail'],
            'fail_pct': round((test_grade_counts['fail'] / total_test_graded) * 100, 1) if total_test_graded > 0 else 0.0,
            'total_graded': total_test_graded,
        },
        'active_assessment_type': assessment_type_param or 'all',
        'performance_trends': performance_trends,
        'clearance_decision': clearance_decision,
        'faculty_comparison': [
            {
                'faculty_id': f['faculty_id'],
                'faculty_name': f['faculty_name'],
                'faculty_code': f['faculty_code'],
                'enrolled': f['enrolled_students_count'],
                'attempted': f['attempted_students_count'],
                'completed': f['completed_students_count'],
                'not_attempted': f['not_attempted_students_count'],
                'cleared_not_attempted': f['cleared_total_not_attempted_count'],
                'avg_score': f['avg_test_score'],
                'pass_rate': f['test_pass_rate'],
            }
            for f in faculty_test_analytics
        ],
        'course_comparison': [
            {
                'course_id': c['course_id'],
                'course_name': c['course_name'],
                'course_code': c['course_code'],
                'faculty_code': c['faculty_code'],
                'enrolled': c['enrolled_students_count'],
                'attempted': c['attempted_students_count'],
                'completed': c['completed_students_count'],
                'not_attempted': c['not_attempted_students_count'],
                'cleared_not_attempted': c['cleared_total_not_attempted_count'],
                'avg_score': c['avg_test_score'],
                'pass_rate': c['test_pass_rate'],
            }
            for c in course_test_analytics[:15]
        ],
        'assessment_funnel': {
            'enrolled': total_students_count,
            'cleared': len(cleared_students_set),
            'attempted': len(all_attempted_students),
            'completed': sum(len(x) for x in course_test_completed_students.values()),
            'passed': sum(course_test_passed.values()),
        }
    }

    return {
        'course_test_analytics': course_test_analytics,
        'faculty_test_analytics': faculty_test_analytics,
        'cleared_non_attempting_students': cleared_non_attempting_students,
        'submissions_hierarchy': submissions_hierarchy,
        'performance_and_clearance_graphs': performance_and_clearance_graphs,
    }

# 13. Reports ViewSet
class ReportsViewSet(viewsets.ViewSet):
    permission_classes = [permissions.IsAuthenticated]

    @action(detail=False, methods=['get'])
    def summary(self, request):
        user = request.user
        
        # Determine scoping for Dean and Faculty Admin/Secretary
        if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            student_qs = User.objects.filter(role='student', faculty__in=assigned_facs)
            lecturer_qs = User.objects.filter(
                models.Q(faculty__in=assigned_facs) | models.Q(assigned_course_units__course__faculty__in=assigned_facs),
                role='lecturer'
            ).distinct()
            total_students = student_qs.count()
            total_lecturers = lecturer_qs.count()
            total_faculties = assigned_facs.count()
            total_courses = Course.objects.filter(faculty__in=assigned_facs).count()
            total_course_units = CourseUnit.objects.filter(course__faculty__in=assigned_facs).count()
            total_exams = Exam.objects.filter(course__faculty__in=assigned_facs).count()
            approved_exams = Exam.objects.filter(course__faculty__in=assigned_facs, is_approved_by_dean=True).count()
            total_tests = Test.objects.filter(course__faculty__in=assigned_facs).count()
            published_tests = Test.objects.filter(course__faculty__in=assigned_facs, is_published=True).count()
            total_class_timetables = ClassTimetable.objects.filter(
                models.Q(faculty__in=assigned_facs) | models.Q(course__faculty__in=assigned_facs)
            ).distinct().count()
            total_exam_timetables = ExamTimetable.objects.filter(
                models.Q(faculty__in=assigned_facs) | models.Q(course__faculty__in=assigned_facs)
            ).distinct().count()
        elif user.role == 'student':
            student_facs = Faculty.objects.filter(id=user.faculty_id) if user.faculty_id else Faculty.objects.none()
            student_courses = get_user_scoped_courses(user)
            student_units = get_user_scoped_course_units(user)
            student_qs = User.objects.filter(id=user.id)
            lecturer_qs = User.objects.filter(
                role='lecturer',
                assigned_course_units__in=student_units
            ).distinct()
            total_students = 1
            total_lecturers = lecturer_qs.count()
            total_faculties = student_facs.count()
            total_courses = student_courses.count()
            total_course_units = student_units.count()
            total_exams = Exam.objects.filter(
                models.Q(course__in=student_courses) | models.Q(course_unit__in=student_units),
                is_published=True, is_approved_by_dean=True
            ).distinct().count()
            approved_exams = total_exams
            total_tests = Test.objects.filter(
                models.Q(course__in=student_courses) | models.Q(course_unit__in=student_units),
                is_published=True
            ).distinct().count()
            published_tests = total_tests
            total_class_timetables = ClassTimetable.objects.filter(
                course__in=student_courses,
                course_unit__in=student_units
            ).distinct().count()
            total_exam_timetables = ExamTimetable.objects.filter(
                models.Q(course__in=student_courses) | models.Q(course_unit__in=student_units)
            ).distinct().count()
        else:
            student_qs = User.objects.filter(role='student')
            total_students = student_qs.count()
            total_lecturers = User.objects.filter(role='lecturer').count()
            total_faculties = Faculty.objects.count()
            total_courses = Course.objects.count()
            total_course_units = CourseUnit.objects.count()
            total_exams = Exam.objects.count()
            approved_exams = Exam.objects.filter(is_approved_by_dean=True).count()
            total_tests = Test.objects.count()
            published_tests = Test.objects.filter(is_published=True).count()
            total_class_timetables = ClassTimetable.objects.count()
            total_exam_timetables = ExamTimetable.objects.count()

        faculty_param = request.query_params.get('faculty')
        course_param = request.query_params.get('course')
        semester_param = request.query_params.get('semester') or request.query_params.get('sem')
        academic_year_param = request.query_params.get('academic_year') or request.query_params.get('acad')
        course_unit_param = request.query_params.get('course_unit') or request.query_params.get('unit')
        clearance_param = request.query_params.get('clearance') or request.query_params.get('clearance_status')
        assessment_type_param = (request.query_params.get('assessment_type') or request.query_params.get('type') or 'all').strip().lower()

        exam_attempts = ExamAttempt.objects.filter(completed_at__isnull=False)
        test_attempts = TestAttempt.objects.filter(completed_at__isnull=False)

        if user.role == 'student':
            exam_attempts = exam_attempts.filter(student=user)
            test_attempts = test_attempts.filter(student=user)
        elif user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            exam_attempts = exam_attempts.filter(
                models.Q(exam__course__faculty__in=assigned_facs) | models.Q(student__faculty__in=assigned_facs)
            ).distinct()
            test_attempts = test_attempts.filter(
                models.Q(test__course__faculty__in=assigned_facs) | models.Q(student__faculty__in=assigned_facs)
            ).distinct()

        if faculty_param and str(faculty_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            f_clean = str(faculty_param).strip()
            if f_clean.isdigit():
                f_id = int(f_clean)
                exam_attempts = exam_attempts.filter(models.Q(exam__course__faculty_id=f_id) | models.Q(student__faculty_id=f_id))
                test_attempts = test_attempts.filter(models.Q(test__course__faculty_id=f_id) | models.Q(student__faculty_id=f_id))
            else:
                exam_attempts = exam_attempts.filter(models.Q(exam__course__faculty__code__iexact=f_clean) | models.Q(student__faculty__code__iexact=f_clean))
                test_attempts = test_attempts.filter(models.Q(test__course__faculty__code__iexact=f_clean) | models.Q(student__faculty__code__iexact=f_clean))

        if course_param and str(course_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            c_clean = str(course_param).strip()
            if c_clean.isdigit():
                c_id = int(c_clean)
                exam_attempts = exam_attempts.filter(exam__course_id=c_id)
                test_attempts = test_attempts.filter(test__course_id=c_id)
            else:
                exam_attempts = exam_attempts.filter(exam__course__code__iexact=c_clean)
                test_attempts = test_attempts.filter(test__course__code__iexact=c_clean)

        if course_unit_param and str(course_unit_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            u_clean = str(course_unit_param).strip()
            if u_clean.isdigit():
                exam_attempts = exam_attempts.filter(exam__course_unit_id=int(u_clean))
                test_attempts = test_attempts.filter(test__course_unit_id=int(u_clean))
            else:
                exam_attempts = exam_attempts.filter(models.Q(exam__course_unit__code__iexact=u_clean) | models.Q(exam__course_unit__name__icontains=u_clean))
                test_attempts = test_attempts.filter(models.Q(test__course_unit__code__iexact=u_clean) | models.Q(test__course_unit__name__icontains=u_clean))

        if semester_param and str(semester_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            s_clean = str(semester_param).strip()
            if s_clean.isdigit() and int(s_clean) > 0:
                exam_attempts = exam_attempts.filter(exam__semester=int(s_clean))
                test_attempts = test_attempts.filter(test__semester=int(s_clean))

        exam_agg = exam_attempts.filter(is_graded=True).aggregate(
            total=models.Count('id'),
            avg=models.Avg('score'),
            passed=models.Count('id', filter=models.Q(score__gte=models.F('exam__pass_mark')))
        )
        exam_total = exam_attempts.count()
        exam_graded_total = exam_agg['total'] or 0
        avg_exam_score = round(float(exam_agg['avg'] or 0.0), 1)
        exam_pass_rate = round(((exam_agg['passed'] or 0) / exam_graded_total) * 100, 1) if exam_graded_total > 0 else 0.0

        test_agg = test_attempts.filter(is_graded=True).aggregate(
            total=models.Count('id'),
            avg=models.Avg('score'),
            passed=models.Count('id', filter=models.Q(score__gte=models.F('test__pass_mark')))
        )
        test_total = test_attempts.count()
        test_graded_total = test_agg['total'] or 0
        avg_test_score = round(float(test_agg['avg'] or 0.0), 1)
        test_pass_rate = round(((test_agg['passed'] or 0) / test_graded_total) * 100, 1) if test_graded_total > 0 else 0.0

        if assessment_type_param in ['exams', 'exam']:
            active_submissions = exam_total
            active_avg_score = avg_exam_score
            active_pass_rate = exam_pass_rate
        elif assessment_type_param in ['tests', 'test']:
            active_submissions = test_total
            active_avg_score = avg_test_score
            active_pass_rate = test_pass_rate
        else:
            active_submissions = exam_total + test_total
            active_graded_total = exam_graded_total + test_graded_total
            active_avg_score = round(((avg_exam_score * exam_graded_total) + (avg_test_score * test_graded_total)) / active_graded_total, 1) if active_graded_total > 0 else 0.0
            active_pass_rate = round(((exam_agg['passed'] or 0) + (test_agg['passed'] or 0)) / active_graded_total * 100, 1) if active_graded_total > 0 else 0.0

        # Optimized single-pass clearance computation with preloaded lookup sets
        acad_effective = academic_year_param if (academic_year_param and str(academic_year_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']) else '2026/2027'
        sem_effective = semester_param if (semester_param and str(semester_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']) else '1'
        exams_data = fetch_external_cleared_students(examtype="EXAMS", acad=acad_effective, sem=sem_effective)
        tests_data = fetch_external_cleared_students(examtype="TESTS", acad=acad_effective, sem=sem_effective)

        def _to_lookup_set_summary(records):
            s = set()
            if isinstance(records, list):
                for item in records:
                    if isinstance(item, dict):
                        for v in item.values():
                            if v and isinstance(v, str):
                                s.add(v.strip().upper())
                    elif isinstance(item, str):
                        s.add(item.strip().upper())
            return s

        api_exam_set = _to_lookup_set_summary(exams_data)
        api_test_set = _to_lookup_set_summary(tests_data)

        now = timezone.now()
        active_temps = TemporaryClearance.objects.filter(
            is_active=True, valid_from__lte=now, expires_at__gte=now
        ).values('student_id', 'clearance_type')

        temp_map = {}
        for tc in active_temps:
            temp_map.setdefault(tc['student_id'], set()).add(tc['clearance_type'])

        s_100 = 0
        s_50 = 0
        s_below_50 = 0
        s_api = 0

        for s in student_qs.values('id', 'reg_number', 'username', 'email', 'tuition_paid_percentage'):
            sid = s['id']
            reg = (s['reg_number'] or '').strip().upper()
            uname = (s['username'] or '').strip().upper()
            email = (s['email'] or '').strip().upper()
            pct = float(s['tuition_paid_percentage'] or 0.0)

            t_types = temp_map.get(sid, set())
            is_temp_ex = ('both' in t_types) or ('exams' in t_types)
            is_temp_ts = ('both' in t_types) or ('tests' in t_types)

            is_api_ex = bool((reg and reg in api_exam_set) or (uname and uname in api_exam_set) or (email and email in api_exam_set))
            is_api_ts = bool((reg and reg in api_test_set) or (uname and uname in api_test_set) or (email and email in api_test_set))
            if is_api_ex or is_api_ts:
                s_api += 1

            is_exam_cleared = is_temp_ex or is_api_ex or (pct >= 100.0)
            is_test_cleared = is_temp_ts or is_temp_ex or is_api_ts or is_api_ex or (pct >= 50.0)

            if is_exam_cleared:
                s_100 += 1
            elif is_test_cleared:
                s_50 += 1
            else:
                s_below_50 += 1

        ext_records_count = len(exams_data) if isinstance(exams_data, list) else 0

        res_data = {
            'total_students': total_students,
            'total_lecturers': total_lecturers,
            'total_faculties': total_faculties,
            'total_courses': total_courses,
            'total_course_units': total_course_units,
            'total_exams': total_exams,
            'approved_exams': approved_exams,
            'dean_approved_exams': approved_exams,
            'total_tests': total_tests,
            'published_tests': published_tests,
            'published_active_tests': published_tests,
            'total_class_timetables': total_class_timetables,
            'total_exam_timetables': total_exam_timetables,
            'total_timetables': total_class_timetables,
            'avg_exam_score': avg_exam_score,
            'avg_test_score': avg_test_score,
            'exam_pass_rate': exam_pass_rate,
            'test_pass_rate': test_pass_rate,
            'total_exam_submissions': exam_total,
            'total_test_submissions': test_total,
            'total_exam_attempts': exam_total,
            'total_test_attempts': test_total,
            # Active and separated assessment metrics
            'assessment_type': assessment_type_param,
            'total_submissions': active_submissions,
            'active_avg_score': active_avg_score,
            'active_pass_rate': active_pass_rate,
            'exam_metrics': {
                'total_submissions': exam_total,
                'graded_submissions': exam_graded_total,
                'ungraded_submissions': max(0, exam_total - exam_graded_total),
                'avg_score': avg_exam_score,
                'pass_rate': exam_pass_rate,
                'passed_count': exam_agg['passed'] or 0,
                'failed_count': max(0, exam_graded_total - (exam_agg['passed'] or 0)),
                'total_papers': total_exams,
                'approved_papers': approved_exams,
            },
            'test_metrics': {
                'total_submissions': test_total,
                'graded_submissions': test_graded_total,
                'ungraded_submissions': max(0, test_total - test_graded_total),
                'avg_score': avg_test_score,
                'pass_rate': test_pass_rate,
                'passed_count': test_agg['passed'] or 0,
                'failed_count': max(0, test_graded_total - (test_agg['passed'] or 0)),
                'total_papers': total_tests,
                'published_papers': published_tests,
            },
            'combined_metrics': {
                'total_submissions': exam_total + test_total,
                'avg_score': active_avg_score,
                'pass_rate': active_pass_rate,
                'total_papers': total_exams + total_tests,
            },
            # Financial Clearance stats consuming CIU Cleared Students API
            'students_100_tuition': s_100,
            'students_50_tuition': s_50,
            'students_below_50_tuition': s_below_50,
            'total_api_cleared_students': s_api,
            'external_api_total_records': ext_records_count,
        }

        # Role-specific additions
        if user.role in ['dvc', 'vc', 'dean', 'admin', 'registrar', 'faculty_admin', 'faculty_secretary']:
            faculty_submissions = []
            if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
                faculties = get_user_assigned_faculties(user)
            else:
                faculties = Faculty.objects.all()

            for fac in faculties:
                fac_students_count = User.objects.filter(role='student', faculty=fac).count()
                fac_exam_attempts = ExamAttempt.objects.filter(
                    models.Q(exam__course__faculty=fac) | models.Q(student__faculty=fac),
                    completed_at__isnull=False
                ).distinct()
                fac_test_attempts = TestAttempt.objects.filter(
                    models.Q(test__course__faculty=fac) | models.Q(student__faculty=fac),
                    completed_at__isnull=False
                ).distinct()

                ex_fac_agg = fac_exam_attempts.filter(is_graded=True).aggregate(
                    total=models.Count('id'),
                    passed=models.Count('id', filter=models.Q(score__gte=models.F('exam__pass_mark')))
                )
                ts_fac_agg = fac_test_attempts.filter(is_graded=True).aggregate(
                    total=models.Count('id'),
                    passed=models.Count('id', filter=models.Q(score__gte=models.F('test__pass_mark')))
                )
                ex_fac_total = fac_exam_attempts.count()
                ex_fac_graded = ex_fac_agg['total'] or 0
                ts_fac_total = fac_test_attempts.count()
                ts_fac_graded = ts_fac_agg['total'] or 0

                faculty_submissions.append({
                    'faculty_id': fac.id,
                    'faculty_name': fac.name,
                    'faculty_code': fac.code,
                    'total_students': fac_students_count,
                    'total_exam_submissions': ex_fac_total,
                    'total_test_submissions': ts_fac_total,
                    'total_submissions': ex_fac_total + ts_fac_total,
                    'exam_pass_rate': round(((ex_fac_agg['passed'] or 0) / ex_fac_graded) * 100, 1) if ex_fac_graded > 0 else 0.0,
                    'test_pass_rate': round(((ts_fac_agg['passed'] or 0) / ts_fac_graded) * 100, 1) if ts_fac_graded > 0 else 0.0,
                })

            res_data['faculty_submissions'] = faculty_submissions

        if user.role == 'student':
            student_exam_attempts = ExamAttempt.objects.filter(student=user, completed_at__isnull=False).select_related('exam')
            student_test_attempts = TestAttempt.objects.filter(student=user, completed_at__isnull=False).select_related('test')

            ex_st_agg = student_exam_attempts.filter(is_graded=True, exam__is_results_released=True).aggregate(
                total=models.Count('id'),
                avg=models.Avg('score'),
                passed=models.Count('id', filter=models.Q(score__gte=models.F('exam__pass_mark')))
            )
            ts_st_agg = student_test_attempts.filter(is_graded=True, test__is_results_released=True).aggregate(
                total=models.Count('id'),
                avg=models.Avg('score'),
                passed=models.Count('id', filter=models.Q(score__gte=models.F('test__pass_mark')))
            )

            res_data['exams_done'] = student_exam_attempts.count()
            res_data['exams_passed'] = ex_st_agg['passed'] or 0
            res_data['exams_failed'] = max(0, (ex_st_agg['total'] or 0) - res_data['exams_passed'])

            res_data['tests_done'] = student_test_attempts.count()
            res_data['tests_passed'] = ts_st_agg['passed'] or 0
            res_data['tests_failed'] = max(0, (ts_st_agg['total'] or 0) - res_data['tests_passed'])

            res_data['average_exam_score'] = round(float(ex_st_agg['avg'] or 0.0), 1)
            res_data['average_test_score'] = round(float(ts_st_agg['avg'] or 0.0), 1)
            res_data['attendance_count'] = AttendanceRecord.objects.filter(student=user).count()
            res_data['enrolled_courses_count'] = total_courses
            res_data['enrolled_course_units_count'] = total_course_units
            res_data['total_exams_count'] = total_exams
            res_data['completed_exams_count'] = res_data.get('exams_done', 0)
            res_data['pending_exams_count'] = max(0, total_exams - res_data.get('exams_done', 0))
            res_data['exam_completion_rate'] = round((res_data['completed_exams_count'] / total_exams * 100), 1) if total_exams > 0 else (100.0 if res_data['completed_exams_count'] > 0 else 0.0)

            res_data['total_tests_count'] = total_tests
            res_data['completed_tests_count'] = res_data.get('tests_done', 0)
            res_data['pending_tests_count'] = max(0, total_tests - res_data.get('tests_done', 0))
            res_data['test_completion_rate'] = round((res_data['completed_tests_count'] / total_tests * 100), 1) if total_tests > 0 else (100.0 if res_data['completed_tests_count'] > 0 else 0.0)

            overall_total = total_exams + total_tests
            overall_done = res_data['completed_exams_count'] + res_data['completed_tests_count']
            res_data['overall_completion_rate'] = round((overall_done / overall_total * 100), 1) if overall_total > 0 else (100.0 if overall_done > 0 else 0.0)

            scores = []
            if ex_st_agg['avg'] is not None:
                scores.append(float(ex_st_agg['avg']))
            if ts_st_agg['avg'] is not None:
                scores.append(float(ts_st_agg['avg']))
            res_data['overall_grade_performance'] = round(sum(scores) / len(scores), 1) if scores else 0.0

            # Pre-index student attempts by unit and course for O(1) matching
            exam_by_unit = {}
            exam_by_course = {}
            for a in student_exam_attempts.order_by('-completed_at'):
                if a.exam and a.exam.course_unit_id and a.exam.course_unit_id not in exam_by_unit:
                    exam_by_unit[a.exam.course_unit_id] = a
                if a.exam and a.exam.course_id and a.exam.course_id not in exam_by_course:
                    exam_by_course[a.exam.course_id] = a

            test_by_unit = {}
            test_by_course = {}
            for a in student_test_attempts.order_by('-completed_at'):
                if a.test and a.test.course_unit_id and a.test.course_unit_id not in test_by_unit:
                    test_by_unit[a.test.course_unit_id] = a
                if a.test and a.test.course_id and a.test.course_id not in test_by_course:
                    test_by_course[a.test.course_id] = a

            registered_units = get_user_scoped_course_units(user).select_related('course').distinct()

            course_reports = []
            for unit in registered_units:
                latest_exam_att = exam_by_unit.get(unit.id) or exam_by_course.get(unit.course_id)
                latest_test_att = test_by_unit.get(unit.id) or test_by_course.get(unit.course_id)

                exam_visible = bool(latest_exam_att and latest_exam_att.is_graded and latest_exam_att.exam and latest_exam_att.exam.is_results_released)
                test_visible = bool(latest_test_att and latest_test_att.is_graded and latest_test_att.test and latest_test_att.test.is_results_released)
                exam_score = float(latest_exam_att.score or 0.0) if exam_visible else None
                test_score = float(latest_test_att.score or 0.0) if test_visible else None
                exam_pm = float(latest_exam_att.exam.pass_mark) if (latest_exam_att and latest_exam_att.exam and latest_exam_att.exam.pass_mark is not None) else 0.0
                test_pm = float(latest_test_att.test.pass_mark if (latest_test_att and latest_test_att.test and latest_test_att.test.pass_mark is not None) else (latest_test_att.test.pass_percentage if (latest_test_att and latest_test_att.test and latest_test_att.test.pass_percentage is not None) else 0.0))

                if not (latest_exam_att or latest_test_att):
                    unit_status = 'NO SUBMISSIONS'
                elif (latest_exam_att and not exam_visible) or (latest_test_att and not test_visible):
                    if (exam_visible and exam_score >= exam_pm) or (test_visible and test_score >= test_pm):
                        unit_status = 'PASSED'
                    else:
                        unit_status = 'UNGRADED / WITHHELD'
                elif (exam_visible and exam_score >= exam_pm) or (test_visible and test_score >= test_pm):
                    unit_status = 'PASSED'
                else:
                    unit_status = 'FAILED'

                course_reports.append({
                    'id': unit.id,
                    'code': unit.code,
                    'name': unit.name,
                    'course_code': unit.course.code if unit.course else '',
                    'exam_score': exam_score if exam_score is not None else 0.0,
                    'test_score': test_score if test_score is not None else 0.0,
                    'has_exam_submission': bool(latest_exam_att),
                    'has_test_submission': bool(latest_test_att),
                    'status': unit_status
                })
            res_data['course_reports'] = course_reports

        elif user.role != 'student':
            # For all authorized staff (lecturer, dean, secretary, admin, execs):
            # Compute comprehensive test analytics per course & faculty, cleared non-attempting students,
            # submissions hierarchy, and performance & clearance graphs!
            try:
                analytics = compute_academic_reports_analytics(
                    user,
                    faculty_param=faculty_param,
                    course_param=course_param,
                    semester_param=semester_param,
                    acad_param=academic_year_param,
                    course_unit_param=course_unit_param,
                    clearance_param=clearance_param,
                    preloaded_exams_data=exams_data,
                    preloaded_tests_data=tests_data,
                    assessment_type_param=assessment_type_param
                )
                res_data.update(analytics)
            except Exception as e:
                logger.exception("Error computing academic reports analytics: %s", e)
                res_data.update({
                    'course_test_analytics': [],
                    'faculty_test_analytics': [],
                    'cleared_non_attempting_students': [],
                    'submissions_hierarchy': [],
                    'performance_and_clearance_graphs': {
                        'clearance_distribution': {'cleared_100': 0, 'cleared_50': 0, 'below_50': 0, 'cleared_attempted': 0, 'cleared_not_attempted': 0, 'total_students': total_students},
                        'grade_distribution': {'distinction': 0, 'distinction_pct': 0, 'credit': 0, 'credit_pct': 0, 'pass': 0, 'pass_pct': 0, 'fail': 0, 'fail_pct': 0, 'total_graded': 0},
                        'performance_trends': [],
                        'clearance_decision': {'total_students': total_students, 'cleared_100': 0, 'cleared_50': 0, 'uncleared': total_students, 'cleared_100_not_attempted': 0, 'cleared_50_not_attempted': 0, 'cleared_attempted': 0, 'clearance_rate_pct': 0.0, 'exam_readiness_pct': 0.0, 'urgent_mobilization_needed': 0},
                        'faculty_comparison': [],
                        'course_comparison': [],
                        'assessment_funnel': {'enrolled': total_students, 'cleared': 0, 'attempted': 0, 'completed': 0, 'passed': 0}
                    }
                })

            if user.role in ['admin', 'platform_coordinator', 'registrar', 'dvc', 'vc', 'dean', 'faculty_admin', 'faculty_secretary']:
                try:
                    res_data['lecturer_assessment_status'] = get_lecturer_assessment_compliance(
                        user,
                        faculty_param=faculty_param,
                        academic_year_param=academic_year_param,
                        semester_param=semester_param,
                        course_param=course_param
                    )
                except Exception as e:
                    logger.exception("Error computing lecturer assessment compliance: %s", e)

            if user.role == 'lecturer':
                lecturer_exams = Exam.objects.filter(lecturer=user)
                lecturer_tests = Test.objects.filter(lecturer=user)
                lecturer_exam_att = ExamAttempt.objects.filter(exam__in=lecturer_exams, completed_at__isnull=False)
                lecturer_test_att = TestAttempt.objects.filter(test__in=lecturer_tests, completed_at__isnull=False)

                res_data['exams_created'] = lecturer_exams.count()
                res_data['tests_created'] = lecturer_tests.count()

                lex_agg = lecturer_exam_att.filter(is_graded=True).aggregate(
                    total=models.Count('id'),
                    passed=models.Count('id', filter=models.Q(score__gte=models.F('exam__pass_mark')))
                )
                lts_agg = lecturer_test_att.filter(is_graded=True).aggregate(
                    total=models.Count('id'),
                    passed=models.Count('id', filter=models.Q(score__gte=models.F('test__pass_mark')))
                )
                lex_total = lecturer_exam_att.count()
                lex_graded = lex_agg['total'] or 0
                lts_total = lecturer_test_att.count()
                lts_graded = lts_agg['total'] or 0
                res_data['total_exam_submissions'] = lex_total
                res_data['total_test_submissions'] = lts_total
                res_data['exam_pass_rate'] = round(((lex_agg['passed'] or 0) / lex_graded) * 100, 1) if lex_graded > 0 else 0.0
                res_data['test_pass_rate'] = round(((lts_agg['passed'] or 0) / lts_graded) * 100, 1) if lts_graded > 0 else 0.0

        return Response(res_data)

    @action(detail=False, methods=['get'])
    def lecturer_assessment_status(self, request):
        user = request.user
        faculty_param = request.query_params.get('faculty')
        course_param = request.query_params.get('course')
        semester_param = request.query_params.get('semester') or request.query_params.get('sem')
        academic_year_param = request.query_params.get('academic_year') or request.query_params.get('acad')
        try:
            data = get_lecturer_assessment_compliance(
                user,
                faculty_param=faculty_param,
                academic_year_param=academic_year_param,
                semester_param=semester_param,
                course_param=course_param
            )
            return Response(data, status=status.HTTP_200_OK)
        except Exception as e:
            logger.exception("Error in ReportsViewSet.lecturer_assessment_status: %s", e)
            return Response({'summary': {}, 'lecturers': []}, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'])
    def test_analytics(self, request):
        user = request.user
        faculty_param = request.query_params.get('faculty')
        course_param = request.query_params.get('course')
        semester_param = request.query_params.get('semester') or request.query_params.get('sem')
        academic_year_param = request.query_params.get('academic_year') or request.query_params.get('acad')
        course_unit_param = request.query_params.get('course_unit') or request.query_params.get('unit')
        clearance_param = request.query_params.get('clearance') or request.query_params.get('clearance_status')
        assessment_type_param = request.query_params.get('assessment_type') or request.query_params.get('type')
        try:
            analytics = compute_academic_reports_analytics(
                user,
                faculty_param=faculty_param,
                course_param=course_param,
                semester_param=semester_param,
                acad_param=academic_year_param,
                course_unit_param=course_unit_param,
                clearance_param=clearance_param,
                assessment_type_param=assessment_type_param
            )
            return Response({
                'course_test_analytics': analytics.get('course_test_analytics', []),
                'faculty_test_analytics': analytics.get('faculty_test_analytics', []),
            })
        except Exception as e:
            logger.exception("Error in ReportsViewSet.test_analytics: %s", e)
            return Response({'course_test_analytics': [], 'faculty_test_analytics': []})

    @action(detail=False, methods=['get'])
    def cleared_non_attempting(self, request):
        user = request.user
        faculty_param = request.query_params.get('faculty')
        course_param = request.query_params.get('course')
        semester_param = request.query_params.get('semester') or request.query_params.get('sem')
        academic_year_param = request.query_params.get('academic_year') or request.query_params.get('acad')
        course_unit_param = request.query_params.get('course_unit') or request.query_params.get('unit')
        clearance_param = request.query_params.get('clearance') or request.query_params.get('clearance_status')
        assessment_type_param = request.query_params.get('assessment_type') or request.query_params.get('type')
        try:
            analytics = compute_academic_reports_analytics(
                user,
                faculty_param=faculty_param,
                course_param=course_param,
                semester_param=semester_param,
                acad_param=academic_year_param,
                course_unit_param=course_unit_param,
                clearance_param=clearance_param,
                assessment_type_param=assessment_type_param
            )
            cleared = analytics.get('cleared_non_attempting_students', [])
            return Response({
                'cleared_non_attempting_students': cleared,
                'total_count': len(cleared),
            })
        except Exception as e:
            logger.exception("Error in ReportsViewSet.cleared_non_attempting: %s", e)
            return Response({'cleared_non_attempting_students': [], 'total_count': 0})

    @action(detail=False, methods=['get'])
    def submissions_hierarchy(self, request):
        user = request.user
        faculty_param = request.query_params.get('faculty')
        course_param = request.query_params.get('course')
        semester_param = request.query_params.get('semester') or request.query_params.get('sem')
        academic_year_param = request.query_params.get('academic_year') or request.query_params.get('acad')
        course_unit_param = request.query_params.get('course_unit') or request.query_params.get('unit')
        clearance_param = request.query_params.get('clearance') or request.query_params.get('clearance_status')
        assessment_type_param = request.query_params.get('assessment_type') or request.query_params.get('type')
        try:
            analytics = compute_academic_reports_analytics(
                user,
                faculty_param=faculty_param,
                course_param=course_param,
                semester_param=semester_param,
                acad_param=academic_year_param,
                course_unit_param=course_unit_param,
                clearance_param=clearance_param,
                assessment_type_param=assessment_type_param
            )
            hierarchy = analytics.get('submissions_hierarchy', [])
            return Response({
                'submissions_hierarchy': hierarchy,
                'total_faculties': len(hierarchy),
            })
        except Exception as e:
            logger.exception("Error in ReportsViewSet.submissions_hierarchy: %s", e)
            return Response({'submissions_hierarchy': [], 'total_faculties': 0})
        academic_year_param = request.query_params.get('academic_year') or request.query_params.get('acad')
        course_unit_param = request.query_params.get('course_unit') or request.query_params.get('unit')
        clearance_param = request.query_params.get('clearance') or request.query_params.get('clearance_status')
        try:
            analytics = compute_academic_reports_analytics(
                user,
                faculty_param=faculty_param,
                course_param=course_param,
                semester_param=semester_param,
                acad_param=academic_year_param,
                course_unit_param=course_unit_param,
                clearance_param=clearance_param
            )
            return Response({
                'submissions_hierarchy': analytics.get('submissions_hierarchy', []),
            })
        except Exception as e:
            logger.exception("Error in ReportsViewSet.submissions_hierarchy: %s", e)
            return Response({'submissions_hierarchy': []})


# 14. Class Timetable ViewSet
class ClassTimetableViewSet(viewsets.ModelViewSet):
    queryset = ClassTimetable.objects.select_related('faculty', 'course', 'course_unit', 'lecturer').all().order_by('class_date', 'day_of_week', 'start_time')
    serializer_class = ClassTimetableSerializer

    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), (IsFacultyAdmin | IsAdmin)()]

    def get_queryset(self):
        user = self.request.user
        qs = ClassTimetable.objects.select_related('faculty', 'course', 'course_unit', 'lecturer').all().order_by('class_date', 'day_of_week', 'start_time')
        if not user or not user.is_authenticated:
            return qs.none()

        # Institutional Policy: Only authorised users (students, lecturers, deans, admins and executives) can see and filter class timetables
        AUTHORIZED_TIMETABLE_ROLES = [
            'student', 'lecturer', 'dean', 'faculty_admin', 'faculty_secretary',
            'admin', 'platform_coordinator', 'vc', 'dvc', 'registrar', 'rector'
        ]
        if getattr(user, 'role', None) not in AUTHORIZED_TIMETABLE_ROLES and not user.is_superuser:
            return qs.none()

        course_param = self.request.query_params.get('courses') or self.request.query_params.get('course') or self.request.query_params.get('course_id')
        course_code = self.request.query_params.get('course_code')
        faculty_param = self.request.query_params.get('faculties') or self.request.query_params.get('faculty')
        course_unit_param = self.request.query_params.get('course_unit') or self.request.query_params.get('unit')
        academic_year = self.request.query_params.get('academic_year') or self.request.query_params.get('academic_years')

        # Role Scoping
        if user.role == 'student':
            student_year = getattr(user, 'year_of_study', 1) or 1
            student_sem = getattr(user, 'semester', 1) or 1
            student_courses = get_user_scoped_courses(user)
            qs = qs.filter(course__in=student_courses).filter(
                models.Q(year_of_study=student_year) | models.Q(year_of_study=0)
            ).filter(
                models.Q(course_unit__semester=student_sem) | models.Q(course_unit__semester=0) | models.Q(course_unit__isnull=True)
            )
        elif user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            qs = qs.filter(models.Q(faculty__in=assigned_facs) | models.Q(course__faculty__in=assigned_facs)).distinct()
        elif user.role == 'lecturer':
            assigned_units = CourseUnit.objects.filter(lecturers=user)
            assigned_courses = Course.objects.filter(models.Q(units__in=assigned_units) | models.Q(id__in=user.assigned_courses.values_list('id', flat=True))).distinct()
            qs = qs.filter(models.Q(lecturer=user) | models.Q(course_unit__in=assigned_units) | models.Q(course__in=assigned_courses)).distinct()

        # Multi-course filtering
        if course_param and str(course_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            c_items = [x.strip() for x in str(course_param).split(',') if x.strip()]
            c_q = models.Q()
            for item in c_items:
                if item.isdigit():
                    c_q |= models.Q(course_id=int(item))
                else:
                    c_q |= models.Q(course__code__iexact=item)
            qs = qs.filter(c_q)

        if course_code:
            qs = qs.filter(course__code__iexact=course_code.strip())

        # Multi-faculty filtering
        if faculty_param and str(faculty_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            f_items = [x.strip() for x in str(faculty_param).split(',') if x.strip()]
            f_q = models.Q()
            for item in f_items:
                if item.isdigit():
                    f_q |= models.Q(faculty_id=int(item)) | models.Q(course__faculty_id=int(item))
                else:
                    f_q |= models.Q(faculty__code__iexact=item) | models.Q(course__faculty__code__iexact=item)
            qs = qs.filter(f_q)

        # Course unit filtering
        if course_unit_param and str(course_unit_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            cu_clean = str(course_unit_param).strip()
            if cu_clean.isdigit():
                qs = qs.filter(course_unit_id=int(cu_clean))
            else:
                qs = qs.filter(models.Q(course_unit__code__iexact=cu_clean) | models.Q(course_unit__name__icontains=cu_clean))

        # Academic year filtering
        if academic_year and str(academic_year).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            ay_clean = str(academic_year).strip()
            if ',' in ay_clean:
                ay_list = [x.strip() for x in ay_clean.split(',') if x.strip()]
                qs = qs.filter(academic_year__in=ay_list)
            else:
                qs = qs.filter(academic_year__iexact=ay_clean)

        # Semester filtering
        sem_param = self.request.query_params.get('semester') or self.request.query_params.get('sem')
        if sem_param and str(sem_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            try:
                s_int = int(sem_param)
                qs = qs.filter(models.Q(course_unit__semester=s_int) | models.Q(course_unit__semester=0) | models.Q(course_unit__isnull=True))
            except (ValueError, TypeError):
                pass

        # Lecturer filtering
        lecturer_param = self.request.query_params.get('lecturer') or self.request.query_params.get('lecturer_id')
        if lecturer_param and str(lecturer_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            lec_clean = str(lecturer_param).strip()
            if lec_clean.isdigit():
                qs = qs.filter(lecturer_id=int(lec_clean))
            else:
                qs = qs.filter(
                    models.Q(lecturer__username__iexact=lec_clean) |
                    models.Q(lecturer__first_name__icontains=lec_clean) |
                    models.Q(lecturer__last_name__icontains=lec_clean)
                )

        return qs.distinct()

    def perform_create(self, serializer):
        user = self.request.user
        timetable = serializer.save(created_by=user)
        log_system_event(user, f"Class Timetable Created: {timetable.course.code} ({timetable.day_of_week})", level='INFO')

    def perform_destroy(self, instance):
        log_system_event(self.request.user, f"Class Timetable Deleted: {instance.course.code} ({instance.day_of_week})", level='WARNING')
        instance.delete()

# 15. Exam Timetable ViewSet
class ExamTimetableViewSet(viewsets.ModelViewSet):
    queryset = ExamTimetable.objects.select_related('faculty', 'course', 'course_unit', 'lecturer', 'invigilator', 'exam').prefetch_related('course_unit__lecturers', 'additional_courses').all().order_by('exam_date', 'start_time')
    serializer_class = ExamTimetableSerializer

    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), (IsRegistrar | IsAdmin | IsPlatformCoordinator)()]

    def update(self, request, *args, **kwargs):
        user = request.user
        if user.role in ['faculty_admin', 'faculty_secretary', 'lecturer']:
            return Response({'detail': 'Permission Denied: Only Academic Registrars and System Administrators can modify exam timetables.'}, status=status.HTTP_403_FORBIDDEN)
        is_admin = user and (user.role == 'admin' or user.is_superuser)
        time_fields = ['exam_date', 'start_time', 'end_time']
        for tf in time_fields:
            if tf in request.data:
                if not is_admin:
                    return Response({
                        'detail': 'Permission Denied: Exam timetable date and times can only be modified by System Administrators.'
                    }, status=status.HTTP_403_FORBIDDEN)
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        kwargs['partial'] = True
        return self.update(request, *args, **kwargs)

    def get_queryset(self):
        user = self.request.user
        qs = ExamTimetable.objects.select_related('faculty', 'course', 'course_unit', 'lecturer', 'invigilator', 'exam').prefetch_related('course_unit__lecturers', 'additional_courses').all().order_by('exam_date', 'start_time')
        if not user or not user.is_authenticated:
            return qs.none()

        # Institutional Policy: Only authorised users (students, lecturers, deans, admins and executives) can see exam timetables
        AUTHORIZED_TIMETABLE_ROLES = [
            'student', 'lecturer', 'dean', 'faculty_admin', 'faculty_secretary',
            'admin', 'platform_coordinator', 'vc', 'dvc', 'registrar', 'academic_registrar', 'rector'
        ]
        if getattr(user, 'role', None) not in AUTHORIZED_TIMETABLE_ROLES and not user.is_superuser:
            return qs.none()

        course_id = self.request.query_params.get('courses') or self.request.query_params.get('course') or self.request.query_params.get('course_id')
        course_code = self.request.query_params.get('course_code')
        faculty_param = self.request.query_params.get('faculty')
        faculties_param = self.request.query_params.get('faculties')
        course_unit_param = self.request.query_params.get('course_unit') or self.request.query_params.get('unit')
        academic_year = self.request.query_params.get('academic_year') or self.request.query_params.get('academic_years')

        if user.role == 'student':
            student_year = getattr(user, 'year_of_study', 1) or 1
            student_sem = getattr(user, 'semester', 1) or 1
            student_courses = get_user_scoped_courses(user)
            qs = qs.filter(
                models.Q(course__in=student_courses) |
                models.Q(additional_courses__in=student_courses)
            ).filter(
                models.Q(year_of_study=student_year) | models.Q(year_of_study=0)
            ).filter(
                models.Q(semester=student_sem) | models.Q(semester=0) |
                models.Q(course_unit__semester=student_sem) | models.Q(course_unit__semester=0)
            )
        elif user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            if not assigned_facs.exists():
                return qs.none()
            qs = qs.filter(
                models.Q(faculty__in=assigned_facs) |
                models.Q(course__faculty__in=assigned_facs) |
                models.Q(course_unit__course__faculty__in=assigned_facs) |
                models.Q(additional_courses__faculty__in=assigned_facs)
            ).distinct()
        elif user.role == 'lecturer':
            assigned_facs = get_user_assigned_faculties(user)
            if not assigned_facs.exists():
                return qs.none()
            assigned_units = CourseUnit.objects.filter(lecturers=user, course__faculty__in=assigned_facs)
            assigned_courses = Course.objects.filter(
                models.Q(units__in=assigned_units) |
                models.Q(id__in=user.assigned_courses.filter(faculty__in=assigned_facs).values_list('id', flat=True))
            ).distinct()
            qs = qs.filter(
                models.Q(lecturer=user) |
                models.Q(invigilator=user) |
                (
                    models.Q(lecturer__isnull=True) & (
                        models.Q(course_unit__in=assigned_units) |
                        models.Q(course__in=assigned_courses) |
                        models.Q(additional_courses__in=assigned_courses)
                    )
                )
            ).filter(
                models.Q(faculty__in=assigned_facs) |
                models.Q(course__faculty__in=assigned_facs) |
                models.Q(course_unit__course__faculty__in=assigned_facs)
            ).distinct()

        # Multi-course filtering
        if course_id and str(course_id).strip() and str(course_id).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            c_items = [x.strip() for x in str(course_id).split(',') if x.strip()]
            c_q = models.Q()
            for item in c_items:
                if item.isdigit():
                    c_int = int(item)
                    c_q |= models.Q(course_id=c_int) | models.Q(course_unit__course_id=c_int) | models.Q(additional_courses__id=c_int)
                else:
                    c_q |= models.Q(course__code__iexact=item) | models.Q(course_unit__course__code__iexact=item) | models.Q(additional_courses__code__iexact=item)
            qs = qs.filter(c_q)
        if course_code:
            qs = qs.filter(models.Q(course__code__iexact=course_code) | models.Q(course_unit__course__code__iexact=course_code) | models.Q(additional_courses__code__iexact=course_code))
        if course_unit_param and str(course_unit_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            cu_clean = str(course_unit_param).strip()
            if cu_clean.isdigit():
                qs = qs.filter(course_unit_id=int(cu_clean))
            else:
                qs = qs.filter(models.Q(course_unit__code__iexact=cu_clean) | models.Q(course_unit__name__icontains=cu_clean))
        # Multi-faculty or single faculty filtering
        target_facs = faculties_param or faculty_param
        if target_facs and str(target_facs).strip() and str(target_facs).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            fac_items = [x.strip() for x in str(target_facs).split(',') if x.strip()]
            fac_q = models.Q()
            for f_item in fac_items:
                if f_item.isdigit():
                    f_id = int(f_item)
                    fac_q |= (
                        models.Q(faculty_id=f_id) |
                        models.Q(course__faculty_id=f_id) |
                        models.Q(course_unit__course__faculty_id=f_id) |
                        models.Q(additional_courses__faculty_id=f_id)
                    )
                else:
                    fac_q |= (
                        models.Q(faculty__code__iexact=f_item) |
                        models.Q(course__faculty__code__iexact=f_item) |
                        models.Q(course_unit__course__faculty__code__iexact=f_item) |
                        models.Q(additional_courses__faculty__code__iexact=f_item)
                    )
            qs = qs.filter(fac_q)

        # Academic Year filtering
        if academic_year and str(academic_year).strip() and str(academic_year).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            ay_clean = str(academic_year).strip()
            if ',' in ay_clean:
                ay_list = [x.strip() for x in ay_clean.split(',') if x.strip()]
                qs = qs.filter(academic_year__in=ay_list)
            else:
                qs = qs.filter(academic_year__iexact=ay_clean)

        # Semester filtering
        sem_param = self.request.query_params.get('semester') or self.request.query_params.get('sem')
        if sem_param and str(sem_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            try:
                s_int = int(sem_param)
                qs = qs.filter(
                    models.Q(semester=s_int) | models.Q(semester=0) |
                    models.Q(course_unit__semester=s_int) | models.Q(course_unit__semester=0)
                )
            except (ValueError, TypeError):
                pass

        # Lecturer filtering (Authorised users filtering by lecturer)
        lecturer_param = self.request.query_params.get('lecturer') or self.request.query_params.get('lecturer_id') or self.request.query_params.get('assigned_lecturer')
        if lecturer_param and str(lecturer_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            lec_clean = str(lecturer_param).strip()
            if lec_clean.isdigit():
                lec_id = int(lec_clean)
                qs = qs.filter(
                    models.Q(lecturer_id=lec_id) |
                    models.Q(invigilator_id=lec_id) |
                    models.Q(course_unit__lecturers__id=lec_id)
                )
            else:
                qs = qs.filter(
                    models.Q(lecturer__username__iexact=lec_clean) |
                    models.Q(lecturer__first_name__icontains=lec_clean) |
                    models.Q(lecturer__last_name__icontains=lec_clean) |
                    models.Q(invigilator__username__iexact=lec_clean) |
                    models.Q(course_unit__lecturers__username__iexact=lec_clean) |
                    models.Q(course_unit__lecturers__first_name__icontains=lec_clean) |
                    models.Q(course_unit__lecturers__last_name__icontains=lec_clean)
                )

        return qs.distinct()

    def _populate_and_validate_timetable(self, user, serializer):
        from rest_framework.exceptions import PermissionDenied, ValidationError
        start_time = serializer.validated_data.get('start_time')
        end_time = serializer.validated_data.get('end_time')
        if start_time and end_time and end_time <= start_time:
            raise ValidationError({'end_time': 'Exam stop time cannot be earlier than or equal to start time.'})

        course = serializer.validated_data.get('course')
        course_unit = serializer.validated_data.get('course_unit')
        if not course and course_unit:
            course = course_unit.course
            serializer.validated_data['course'] = course

        faculty = serializer.validated_data.get('faculty') or (course.faculty if course else None)
        if user.role in ['faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            if not faculty and assigned_facs.exists():
                faculty = assigned_facs.first()
            if (faculty and faculty not in assigned_facs) or (course and course.faculty and course.faculty not in assigned_facs):
                raise PermissionDenied("Permission Denied: Faculty Administrators can only create or modify exam timetables for their respective faculties and courses.")
        if faculty:
            serializer.validated_data['faculty'] = faculty

        # Auto-populate assigned lecturer from course unit or course
        if course_unit:
            if not serializer.validated_data.get('lecturer'):
                auto_lec = course_unit.lecturers.first()
                if auto_lec:
                    serializer.validated_data['lecturer'] = auto_lec
            if not serializer.validated_data.get('year_of_study'):
                serializer.validated_data['year_of_study'] = course_unit.year_of_study or 1
            if not serializer.validated_data.get('semester'):
                serializer.validated_data['semester'] = course_unit.semester or 1
        elif course and not serializer.validated_data.get('lecturer'):
            unit_with_lec = course.units.filter(lecturers__isnull=False).first()
            if unit_with_lec:
                serializer.validated_data['lecturer'] = unit_with_lec.lecturers.first()
            else:
                course_lec = User.objects.filter(role='lecturer', assigned_courses=course).first()
                if course_lec:
                    serializer.validated_data['lecturer'] = course_lec

    def perform_create(self, serializer):
        from rest_framework.exceptions import PermissionDenied
        user = self.request.user
        if user.role in ['faculty_admin', 'faculty_secretary', 'lecturer', 'student']:
            raise PermissionDenied("Permission Denied: Only Academic Registrars, Platform Coordinators, and System Administrators can create exam timetables.")
        self._populate_and_validate_timetable(user, serializer)
        timetable = serializer.save(created_by=user)
        target_course_ids = self.request.data.get('target_course_ids') or self.request.data.get('additional_courses', [])
        if target_course_ids and isinstance(target_course_ids, list):
            target_courses = Course.objects.filter(id__in=[int(cid) for cid in target_course_ids if str(cid).isdigit()])
            timetable.additional_courses.set(target_courses)
        log_system_event(user, f"Exam Timetable Created: {timetable.title} on {timetable.exam_date}", level='INFO')

    def perform_update(self, serializer):
        from rest_framework.exceptions import PermissionDenied
        user = self.request.user
        if user.role in ['faculty_admin', 'faculty_secretary', 'lecturer', 'student']:
            raise PermissionDenied("Permission Denied: Only Academic Registrars, Platform Coordinators, and System Administrators can modify exam timetables.")
        self._populate_and_validate_timetable(user, serializer)
        timetable = serializer.save()
        target_course_ids = self.request.data.get('target_course_ids') or self.request.data.get('additional_courses')
        if target_course_ids is not None and isinstance(target_course_ids, list):
            target_courses = Course.objects.filter(id__in=[int(cid) for cid in target_course_ids if str(cid).isdigit()])
            timetable.additional_courses.set(target_courses)
        log_system_event(user, f"Exam Timetable Updated: {timetable.title} on {timetable.exam_date}", level='INFO')

    def perform_destroy(self, instance):
        from rest_framework.exceptions import PermissionDenied
        user = self.request.user
        if user.role in ['faculty_admin', 'faculty_secretary', 'lecturer', 'student']:
            raise PermissionDenied("Permission Denied: Only Academic Registrars, Platform Coordinators, and System Administrators can delete exam timetables.")
        log_system_event(user, f"Exam Timetable Deleted: {instance.title}", level='WARNING')
        instance.delete()

# 16. System Audit Log ViewSet
from rest_framework.pagination import PageNumberPagination

class SystemLogPagination(PageNumberPagination):
    page_size = 50
    page_size_query_param = 'page_size'
    max_page_size = 250

    def get_paginated_response(self, data):
        return Response({
            'count': self.page.paginator.count,
            'total_pages': self.page.paginator.num_pages,
            'current_page': self.page.number,
            'page_size': self.get_page_size(self.request),
            'next': self.get_next_link(),
            'previous': self.get_previous_link(),
            'results': data
        })

class SystemLogViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = SystemLog.objects.select_related('user').all().order_by('-timestamp')
    serializer_class = SystemLogSerializer
    pagination_class = SystemLogPagination

    @property
    def paginator(self):
        if self.request.query_params.get('all') in ['true', '1'] or self.request.query_params.get('pagination') in ['false', '0']:
            return None
        return super().paginator

    def get_permissions(self):
        if self.action == 'export_csv':
            return [permissions.AllowAny()]
        return [permissions.IsAuthenticated(), IsAdmin()]

    def get_queryset(self):
        qs = SystemLog.objects.select_related('user').all().order_by('-timestamp')
        level = self.request.query_params.get('level')
        search = self.request.query_params.get('search')
        if level and level != 'ALL':
            qs = qs.filter(level=level.upper())
        if search:
            qs = qs.filter(
                models.Q(action__icontains=search) |
                models.Q(details__icontains=search) |
                models.Q(user__username__icontains=search) |
                models.Q(user__first_name__icontains=search) |
                models.Q(user__last_name__icontains=search)
            )
        return qs

    @action(detail=False, methods=['get'])
    def export_csv(self, request):
        authenticate_token_param(request)
        if not request.user or not request.user.is_authenticated or request.user.role not in ['admin', 'platform_coordinator']:
            return Response({'detail': 'Authentication credentials were not provided or unauthorized.'}, status=status.HTTP_401_UNAUTHORIZED)

        qs = self.get_queryset()
        response = HttpResponse(content_type='text/csv')
        response['Content-Disposition'] = f'attachment; filename="System_Audit_Logs_{timezone.now().strftime("%Y%m%d_%H%M")}.csv"'

        writer = csv.writer(response)
        writer.writerow(['Timestamp (EAT)', 'Level', 'User', 'Role', 'Action Event', 'Audit Details', 'IP Address'])

        for log in qs:
            ts_eat = timezone.localtime(log.timestamp).strftime('%Y-%m-%d %H:%M:%S EAT') if log.timestamp else ''
            writer.writerow([
                ts_eat,
                log.level,
                log.user.username if log.user else 'System',
                log.user.role if log.user else 'N/A',
                log.action,
                log.details or '',
                log.ip_address or ''
            ])

        return response

# 17. Proctoring Settings ViewSet (System Admin Controlled)
class ProctoringSettingViewSet(viewsets.ModelViewSet):
    queryset = ProctoringSetting.objects.all()
    serializer_class = ProctoringSettingSerializer

    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), IsAdmin()]

    def list(self, request, *args, **kwargs):
        setting, _ = ProctoringSetting.objects.get_or_create(id=1, defaults={'is_proctoring_enabled': True, 'require_webcam': True, 'snapshot_retention_days': 30})
        return Response(ProctoringSettingSerializer(setting).data)

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin])
    def toggle(self, request):
        if getattr(request.user, 'role', None) != 'admin' and not request.user.is_superuser:
            return Response({'detail': 'Permission Denied: Only institutional administrators can toggle proctoring.'}, status=status.HTTP_403_FORBIDDEN)
        setting, _ = ProctoringSetting.objects.get_or_create(id=1, defaults={'is_proctoring_enabled': True, 'require_webcam': True, 'auto_submit_on_tab_switch': True, 'snapshot_retention_days': 30})
        new_val = request.data.get('is_proctoring_enabled')
        if new_val is not None:
            setting.is_proctoring_enabled = bool(new_val)
        else:
            setting.is_proctoring_enabled = not setting.is_proctoring_enabled
        setting.updated_by = request.user
        setting.save()
        log_system_event(request.user, f"Global Live Assessment Proctoring set to {setting.is_proctoring_enabled}", level='AUDIT')
        return Response({
            'detail': f"Global live assessment proctoring system {'ACTIVATED' if setting.is_proctoring_enabled else 'DEACTIVATED'}.",
            'is_proctoring_enabled': setting.is_proctoring_enabled,
            'auto_submit_on_tab_switch': setting.auto_submit_on_tab_switch,
            'snapshot_retention_days': getattr(setting, 'snapshot_retention_days', 30)
        })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin])
    def toggle_autosubmit(self, request):
        if getattr(request.user, 'role', None) != 'admin' and not request.user.is_superuser:
            return Response({'detail': 'Permission Denied: Only institutional administrators can toggle 3-tab auto-submit.'}, status=status.HTTP_403_FORBIDDEN)
        setting, _ = ProctoringSetting.objects.get_or_create(id=1, defaults={'is_proctoring_enabled': True, 'require_webcam': True, 'auto_submit_on_tab_switch': True, 'snapshot_retention_days': 30})
        new_val = request.data.get('auto_submit_on_tab_switch')
        if new_val is not None:
            setting.auto_submit_on_tab_switch = bool(new_val)
        else:
            setting.auto_submit_on_tab_switch = not setting.auto_submit_on_tab_switch
        setting.updated_by = request.user
        setting.save()
        status_label = "ENABLED" if setting.auto_submit_on_tab_switch else "DISABLED"
        log_system_event(
            request.user,
            "AUTO_SUBMIT_ON_TAB_SWITCH_TOGGLED",
            level='AUDIT',
            details=f"Admin {request.user.username} set auto-submission on 3 tab switches to {status_label}."
        )
        return Response({
            'detail': f"Automatic exam submission on 3 tab switches is now {status_label}.",
            'auto_submit_on_tab_switch': setting.auto_submit_on_tab_switch,
            'is_proctoring_enabled': setting.is_proctoring_enabled,
            'snapshot_retention_days': getattr(setting, 'snapshot_retention_days', 30)
        })

    @action(detail=False, methods=['post'], url_path='toggle_tab_switch_auto_submit', permission_classes=[permissions.IsAuthenticated, IsAdmin])
    def toggle_tab_switch_auto_submit(self, request):
        return self.toggle_autosubmit(request)

    @action(detail=False, methods=['post', 'patch'], permission_classes=[permissions.IsAuthenticated, IsAdmin])
    def update_retention(self, request):
        if getattr(request.user, 'role', None) != 'admin' and not request.user.is_superuser:
            return Response({'detail': 'Permission Denied: Only institutional administrators can update snapshot retention.'}, status=status.HTTP_403_FORBIDDEN)
        setting, _ = ProctoringSetting.objects.get_or_create(id=1, defaults={'is_proctoring_enabled': True, 'require_webcam': True, 'auto_submit_on_tab_switch': True, 'snapshot_retention_days': 30})
        days = request.data.get('snapshot_retention_days')
        if days is not None:
            try:
                setting.snapshot_retention_days = max(1, int(days))
                setting.updated_by = request.user
                setting.save(update_fields=['snapshot_retention_days', 'updated_by'])
            except (ValueError, TypeError):
                return Response({'detail': 'snapshot_retention_days must be a valid integer.'}, status=status.HTTP_400_BAD_REQUEST)
        return Response(ProctoringSettingSerializer(setting).data)


# 17c. Clearance Gate Settings ViewSet (System Admin Controlled 50% & 100% Fee Gates)
class ClearanceGateSettingViewSet(viewsets.ModelViewSet):
    """
    Manages global 50% (Tests) and 100% (Exams) tuition clearance requirement gates.
    Only system administrators can toggle these switches on or off.
    When gates are disabled, all students are permitted to access tests/exams.
    """
    queryset = ClearanceGateSetting.objects.all()
    serializer_class = ClearanceGateSettingSerializer

    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), IsAdmin()]

    def list(self, request, *args, **kwargs):
        setting = ClearanceGateSetting.get_settings()
        return Response(ClearanceGateSettingSerializer(setting).data)

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def toggle_50_test_gate(self, request):
        if getattr(request.user, 'role', None) != 'admin' and not request.user.is_superuser:
            return Response(
                {'detail': 'Permission Denied: Only institutional system administrators are authorized to toggle the 50% tuition clearance test gate.'},
                status=status.HTTP_403_FORBIDDEN
            )
        setting = ClearanceGateSetting.get_settings()
        new_val = request.data.get('is_test_50_gate_enabled')
        if new_val is not None:
            if isinstance(new_val, str):
                setting.is_test_50_gate_enabled = new_val.strip().lower() in ['true', '1', 'yes', 'on']
            else:
                setting.is_test_50_gate_enabled = bool(new_val)
        else:
            setting.is_test_50_gate_enabled = not setting.is_test_50_gate_enabled
        setting.updated_by = request.user
        setting.save()
        status_label = "ENABLED (50% Tuition Fee Requirement Enforced)" if setting.is_test_50_gate_enabled else "DISABLED (All Students Permitted to Attempt Tests)"
        log_system_event(
            request.user,
            "CLEARANCE_GATE_50_TEST_TOGGLED",
            level='AUDIT',
            details=f"Admin {request.user.username} set 50% Test Tuition Gate to {status_label}."
        )
        return Response({
            'detail': f"50% Test Tuition Gate is now {status_label}.",
            'setting': ClearanceGateSettingSerializer(setting).data,
            'is_test_50_gate_enabled': setting.is_test_50_gate_enabled,
            'is_exam_100_gate_enabled': setting.is_exam_100_gate_enabled
        })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def toggle_100_exam_gate(self, request):
        if getattr(request.user, 'role', None) != 'admin' and not request.user.is_superuser:
            return Response(
                {'detail': 'Permission Denied: Only institutional system administrators are authorized to toggle the 100% tuition clearance exam gate.'},
                status=status.HTTP_403_FORBIDDEN
            )
        setting = ClearanceGateSetting.get_settings()
        new_val = request.data.get('is_exam_100_gate_enabled')
        if new_val is not None:
            if isinstance(new_val, str):
                setting.is_exam_100_gate_enabled = new_val.strip().lower() in ['true', '1', 'yes', 'on']
            else:
                setting.is_exam_100_gate_enabled = bool(new_val)
        else:
            setting.is_exam_100_gate_enabled = not setting.is_exam_100_gate_enabled
        setting.updated_by = request.user
        setting.save()
        status_label = "ENABLED (100% Tuition Fee Requirement Enforced)" if setting.is_exam_100_gate_enabled else "DISABLED (All Students Permitted to Attempt Final Exams)"
        log_system_event(
            request.user,
            "CLEARANCE_GATE_100_EXAM_TOGGLED",
            level='AUDIT',
            details=f"Admin {request.user.username} set 100% Exam Tuition Gate to {status_label}."
        )
        return Response({
            'detail': f"100% Exam Tuition Gate is now {status_label}.",
            'setting': ClearanceGateSettingSerializer(setting).data,
            'is_test_50_gate_enabled': setting.is_test_50_gate_enabled,
            'is_exam_100_gate_enabled': setting.is_exam_100_gate_enabled
        })

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def update_gates(self, request):
        if getattr(request.user, 'role', None) != 'admin' and not request.user.is_superuser:
            return Response(
                {'detail': 'Permission Denied: Only institutional system administrators are authorized to update tuition clearance gates.'},
                status=status.HTTP_403_FORBIDDEN
            )
        setting = ClearanceGateSetting.get_settings()
        test_val = request.data.get('is_test_50_gate_enabled')
        exam_val = request.data.get('is_exam_100_gate_enabled')
        if test_val is not None:
            if isinstance(test_val, str):
                setting.is_test_50_gate_enabled = test_val.strip().lower() in ['true', '1', 'yes', 'on']
            else:
                setting.is_test_50_gate_enabled = bool(test_val)
        if exam_val is not None:
            if isinstance(exam_val, str):
                setting.is_exam_100_gate_enabled = exam_val.strip().lower() in ['true', '1', 'yes', 'on']
            else:
                setting.is_exam_100_gate_enabled = bool(exam_val)
        setting.updated_by = request.user
        setting.save()
        log_system_event(
            request.user,
            "CLEARANCE_GATES_UPDATED",
            level='AUDIT',
            details=f"Admin {request.user.username} updated clearance gates: 50% Tests={setting.is_test_50_gate_enabled}, 100% Exams={setting.is_exam_100_gate_enabled}."
        )
        return Response({
            'detail': 'Clearance gates updated successfully.',
            'setting': ClearanceGateSettingSerializer(setting).data,
            'is_test_50_gate_enabled': setting.is_test_50_gate_enabled,
            'is_exam_100_gate_enabled': setting.is_exam_100_gate_enabled
        })


# 17b. Pre-login System Notice & Maintenance Setting API
class SystemNoticeView(APIView):
    """
    Public GET endpoint to view active system update notices before login.
    Authenticated POST/PATCH endpoint for Admins & Platform Coordinators to update/toggle.
    """
    def get_permissions(self):
        if self.request.method == 'GET':
            return [permissions.AllowAny()]
        return [permissions.IsAuthenticated(), (IsAdmin | IsPlatformCoordinator)()]

    def get(self, request):
        setting, _ = SystemNoticeSetting.objects.get_or_create(id=1)
        serializer = SystemNoticeSettingSerializer(setting)
        return Response(serializer.data, status=status.HTTP_200_OK)

    def post(self, request):
        setting, _ = SystemNoticeSetting.objects.get_or_create(id=1)
        serializer = SystemNoticeSettingSerializer(setting, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save(updated_by=request.user)
            log_system_event(
                request.user, 
                f"SYSTEM_NOTICE_UPDATED: Active={setting.is_active}, Type={setting.notice_type}", 
                level='AUDIT',
                details=f"Title: {setting.title} | Blocking: {setting.is_blocking}"
            )
            return Response(serializer.data, status=status.HTTP_200_OK)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def patch(self, request):
        return self.post(request)


# 17c. High-Availability Health Check & Gateway Ping API
class HealthCheckView(APIView):
    """
    Lightweight health check endpoint for reverse proxies (Nginx), load balancers,
    and uptime monitoring services to verify system status, database connectivity, and Ugandan time.
    """
    permission_classes = [permissions.AllowAny]

    def get(self, request):
        from django.db import connection
        db_ok = True
        db_latency_ms = None
        t0 = timezone.now()
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
                cursor.fetchone()
            db_latency_ms = round((timezone.now() - t0).total_seconds() * 1000, 2)
        except Exception:
            db_ok = False

        status_code = status.HTTP_200_OK if db_ok else status.HTTP_503_SERVICE_UNAVAILABLE
        return Response({
            'status': 'healthy' if db_ok else 'unhealthy',
            'database': 'connected' if db_ok else 'disconnected',
            'db_latency_ms': db_latency_ms,
            'server_time_eat': timezone.now().strftime('%Y-%m-%d %H:%M:%S %Z'),
            'portal_version': '1.2.0',
            'environment': 'development' if settings.DEBUG else 'production'
        }, status=status_code)


# 18. Temporary Clearance Management ViewSet
class TemporaryClearanceViewSet(viewsets.ModelViewSet):
    serializer_class = TemporaryClearanceSerializer

    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), CanIssueTemporaryClearance()]

    def get_queryset(self):
        user = self.request.user
        qs = TemporaryClearance.objects.select_related('student', 'granted_by', 'student__faculty').all().order_by('-created_at')
        if user.role == 'student':
            qs = qs.filter(student=user)
        elif user.role == 'faculty_admin':
            qs = qs.filter(student__faculty=user.administered_faculties.first())
        elif user.role == 'dean':
            qs = qs.filter(student__faculty=user.managed_faculties.first())
        return qs

    def perform_create(self, serializer):
        user = self.request.user
        if user.role not in ['admin', 'accounts'] and not user.is_superuser:
            raise serializers.ValidationError({"detail": "Permission Denied: Temporary clearance can only be issued by an Accounts personnel or the System Admin."})

        duration_days = int(self.request.data.get('duration_days', 7))
        custom_expiry = self.request.data.get('expires_at')
        if custom_expiry:
            expires_at = timezone.datetime.fromisoformat(custom_expiry.replace('Z', '+00:00'))
        else:
            expires_at = timezone.now() + timezone.timedelta(days=duration_days)

        clearance = serializer.save(granted_by=self.request.user, expires_at=expires_at)
        log_system_event(
            self.request.user,
            "TEMPORARY_CLEARANCE_GRANTED",
            level="AUDIT",
            details=f"Granted temporary clearance ({clearance.clearance_type}) for student {clearance.student.username} until {clearance.expires_at.strftime('%Y-%m-%d %H:%M')}."
        )

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, CanIssueTemporaryClearance])
    def revoke(self, request, pk=None):
        clearance = self.get_object()
        clearance.is_active = False
        clearance.save()
        log_system_event(request.user, "TEMPORARY_CLEARANCE_REVOKED", level="AUDIT", details=f"Revoked temporary clearance for {clearance.student.username}")
        return Response({'detail': f'Temporary clearance for {clearance.student.username} revoked.'})

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated, CanIssueTemporaryClearance])
    def extend(self, request, pk=None):
        clearance = self.get_object()
        days = int(request.data.get('days', 7))
        clearance.expires_at = clearance.expires_at + timezone.timedelta(days=days)
        clearance.is_active = True
        clearance.save()
        log_system_event(request.user, "TEMPORARY_CLEARANCE_EXTENDED", level="AUDIT", details=f"Extended temporary clearance for {clearance.student.username} by {days} days.")
        return Response({'detail': f'Extended clearance by {days} days until {clearance.expires_at.strftime("%Y-%m-%d %H:%M")}.'})

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, CanIssueTemporaryClearance])
    def bulk_create(self, request):
        student_ids = request.data.get('student_ids', [])
        duration_days = int(request.data.get('duration_days', 7))
        clearance_type = request.data.get('clearance_type', 'both')
        reason = request.data.get('reason', 'Bulk Administrative Clearance Override')

        if not student_ids:
            return Response({'detail': 'student_ids list is required.'}, status=status.HTTP_400_BAD_REQUEST)

        expires_at = timezone.now() + timezone.timedelta(days=duration_days)
        created_count = 0
        students = User.objects.filter(id__in=student_ids, role='student')
        for s in students:
            TemporaryClearance.objects.create(
                student=s,
                granted_by=request.user,
                clearance_type=clearance_type,
                expires_at=expires_at,
                reason=reason,
                is_active=True
            )
            created_count += 1

        log_system_event(request.user, "TEMPORARY_CLEARANCE_BULK_GRANTED", level="AUDIT", details=f"Bulk granted clearance for {created_count} students for {duration_days} days.")
        return Response({'detail': f'Granted temporary clearance for {created_count} students.', 'count': created_count})

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, CanIssueTemporaryClearance])
    def upload_bulk_clearance(self, request):
        file_obj = request.FILES.get('file') or request.FILES.get('excel_file')
        if not file_obj:
            return Response({'detail': 'Please upload an Excel (.xlsx/.xls) or CSV (.csv) file.'}, status=status.HTTP_400_BAD_REQUEST)

        duration_days = int(request.data.get('duration_days', 7))
        clearance_type = request.data.get('clearance_type', 'both')
        reason = request.data.get('reason', 'Bulk Excel Temporary Clearance Grant')
        expires_at = timezone.now() + timezone.timedelta(days=duration_days)

        filename = file_obj.name.lower()
        reg_numbers_or_usernames = []

        try:
            if filename.endswith('.csv'):
                decoded = file_obj.read().decode('utf-8-sig', errors='ignore')
                reader = csv.reader(decoded.splitlines())
                header = None
                for r in reader:
                    if not r or not any(r): continue
                    if header is None:
                        header = [c.strip().lower() for c in r]
                        continue
                    row_dict = {header[i]: r[i].strip() for i in range(min(len(header), len(r)))}
                    val = row_dict.get('reg_number') or row_dict.get('registration_number') or row_dict.get('reg_no') or row_dict.get('username') or row_dict.get('student_no') or (r[0].strip() if r else '')
                    if val:
                        reg_numbers_or_usernames.append(val)
            elif filename.endswith(('.xlsx', '.xls')):
                import openpyxl
                wb = openpyxl.load_workbook(file_obj, data_only=True)
                ws = wb.active
                header = None
                for row in ws.iter_rows(values_only=True):
                    if not row or not any(row): continue
                    row_vals = [str(cell).strip() if cell is not None else '' for cell in row]
                    if header is None:
                        header = [c.lower() for c in row_vals]
                        continue
                    row_dict = {header[i]: row_vals[i] for i in range(min(len(header), len(row_vals)))}
                    val = row_dict.get('reg_number') or row_dict.get('registration_number') or row_dict.get('reg_no') or row_dict.get('username') or row_dict.get('student_no') or (row_vals[0] if row_vals else '')
                    if val:
                        reg_numbers_or_usernames.append(val)
        except Exception as e:
            return Response({'detail': f'Error parsing Excel/CSV file: {str(e)}'}, status=status.HTTP_400_BAD_REQUEST)

        created_count = 0
        cleared_students = []
        for term in reg_numbers_or_usernames:
            term_clean = term.strip().upper()
            student = User.objects.filter(
                models.Q(role='student') & (
                    models.Q(reg_number__iexact=term_clean) |
                    models.Q(username__iexact=term_clean) |
                    models.Q(email__iexact=term_clean)
                )
            ).first()

            if not student:
                for s in User.objects.filter(role='student'):
                    if s.registration_number and s.registration_number.upper() == term_clean:
                        student = s
                        break

            if student:
                TemporaryClearance.objects.create(
                    student=student,
                    granted_by=request.user,
                    clearance_type=clearance_type,
                    expires_at=expires_at,
                    reason=reason,
                    is_active=True
                )
                created_count += 1
                cleared_students.append({
                    'id': student.id,
                    'username': student.username,
                    'reg_number': student.reg_number or student.registration_number,
                    'name': student.get_full_name() or student.username,
                    'expires_at': expires_at.strftime('%Y-%m-%d %H:%M')
                })

        log_system_event(request.user, "TEMPORARY_CLEARANCE_EXCEL_GRANTED", level="AUDIT", details=f"Granted bulk temporary clearance for {created_count} students via Excel import.")
        return Response({
            'detail': f'Successfully granted temporary clearance for {created_count} students.',
            'count': created_count,
            'cleared_students': cleared_students
        })



# 19. Question Bank ViewSets
class QuestionBankViewSet(viewsets.ModelViewSet):
    serializer_class = QuestionBankSerializer

    def get_permissions(self):
        if self.action in ['list', 'retrieve']:
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), (IsLecturer | IsAdmin | IsFacultyAdmin)()]

    def get_queryset(self):
        user = self.request.user
        qs = QuestionBank.objects.select_related('course', 'course_unit', 'created_by').prefetch_related('items').all().order_by('-created_at')
        if user.role == 'lecturer':
            return qs.filter(models.Q(created_by=user) | models.Q(course__units__lecturers=user)).distinct()
        return qs

    def perform_create(self, serializer):
        bank = serializer.save(created_by=self.request.user)
        log_system_event(self.request.user, "QUESTION_BANK_CREATED", level="INFO", details=f"Created Question Bank: {bank.title} ({bank.course.code})")

    @action(detail=True, methods=['post'])
    def import_to_test(self, request, pk=None):
        bank = self.get_object()
        test_id = request.data.get('test_id')
        exam_id = request.data.get('exam_id')

        if not test_id and not exam_id:
            return Response({'detail': 'test_id or exam_id is required.'}, status=status.HTTP_400_BAD_REQUEST)

        imported_count = 0
        if test_id:
            try:
                test_obj = Test.objects.get(id=test_id)
                if request.user.role == 'lecturer' and test_obj.lecturer != request.user:
                    return Response({'detail': 'Permission Denied: You can only import questions into tests that you created.'}, status=status.HTTP_403_FORBIDDEN)
                for item in bank.items.all():
                    TestQuestion.objects.create(
                        test=test_obj,
                        question_text=item.question_text,
                        question_type=item.question_type,
                        option_a=item.option_a,
                        option_b=item.option_b,
                        option_c=item.option_c,
                        option_d=item.option_d,
                        correct_answer=item.correct_answer,
                        points=item.points,
                        explanation=item.explanation
                    )
                    imported_count += 1
                log_system_event(request.user, "QUESTION_BANK_IMPORTED", level="INFO", details=f"Imported {imported_count} questions from bank '{bank.title}' into test '{test_obj.title}'")
            except Test.DoesNotExist:
                return Response({'detail': 'Test not found.'}, status=status.HTTP_404_NOT_FOUND)
        elif exam_id:
            try:
                exam_obj = Exam.objects.get(id=exam_id)
                if request.user.role == 'lecturer':
                    if exam_obj.lecturer != request.user:
                        return Response({'detail': 'Permission Denied: You can only import questions into exams that you created.'}, status=status.HTTP_403_FORBIDDEN)
                    if exam_obj.is_approved_by_dean:
                        return Response({'detail': 'Permission Denied: Approved exams cannot be modified by the lecturer.'}, status=status.HTTP_403_FORBIDDEN)
                for item in bank.items.all():
                    Question.objects.create(
                        exam=exam_obj,
                        question_text=item.question_text,
                        option_a=item.option_a or '',
                        option_b=item.option_b or '',
                        option_c=item.option_c or '',
                        option_d=item.option_d or '',
                        correct_option=(item.correct_answer.strip().upper() if item.correct_answer else 'A')[:1]
                    )
                    imported_count += 1
                log_system_event(request.user, "QUESTION_BANK_IMPORTED", level="INFO", details=f"Imported {imported_count} questions from bank '{bank.title}' into exam '{exam_obj.title}'")
            except Exam.DoesNotExist:
                return Response({'detail': 'Exam not found.'}, status=status.HTTP_404_NOT_FOUND)

        return Response({'detail': f'Successfully imported {imported_count} questions from Question Bank.', 'count': imported_count})


class QuestionBankItemViewSet(viewsets.ModelViewSet):
    serializer_class = QuestionBankItemSerializer
    permission_classes = [permissions.IsAuthenticated, IsLecturer | IsAdmin | IsFacultyAdmin]

    def get_queryset(self):
        return QuestionBankItem.objects.all()


def cleanup_expired_proctor_snapshots():
    """
    Automatically prunes candidate proctoring snapshots past their explicit prune_at date,
    or older than snapshot_retention_days for rows without an explicit prune_at date.
    """
    try:
        now = timezone.now()
        setting = ProctoringSetting.objects.filter(id=1).first()
        retention_days = getattr(setting, 'snapshot_retention_days', 30)
        if retention_days is None:
            retention_days = 30
        q = models.Q(prune_at__isnull=False, prune_at__lte=now)
        if retention_days > 0:
            cutoff = now - timezone.timedelta(days=retention_days)
            q |= models.Q(prune_at__isnull=True, captured_at__lt=cutoff)
        deleted_count, _ = ProctorSnapshot.objects.filter(q).delete()
        return deleted_count
    except Exception:
        return 0


# 20. Proctoring Monitoring ViewSet
class ProctoringMonitorViewSet(viewsets.ModelViewSet):
    serializer_class = ProctorSnapshotSerializer

    def get_permissions(self):
        if self.action in ['stream_snapshot', 'log_tab_switch', 'log_camera_state', 'active_warnings', 'acknowledge_warning']:
            return [permissions.IsAuthenticated(), IsStudent()]
        if self.action in ['export_logs_csv', 'export_screenshots_zip', 'download_image']:
            return [permissions.AllowAny()]
        return [permissions.IsAuthenticated(), IsStaffUser()]

    def _apply_date_and_exam_filters(self, qs, request):
        from datetime import datetime, time as dt_time

        exam_param = request.query_params.get('exam_id') or request.query_params.get('exam')
        if exam_param and str(exam_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            e_clean = str(exam_param).strip()
            if e_clean.isdigit():
                qs = qs.filter(exam_id=int(e_clean))
            else:
                qs = qs.filter(models.Q(exam__title__icontains=e_clean) | models.Q(exam__course_unit__code__iexact=e_clean))

        test_param = request.query_params.get('test_id') or request.query_params.get('test')
        if test_param and str(test_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            t_clean = str(test_param).strip()
            if t_clean.isdigit():
                qs = qs.filter(test_id=int(t_clean))
            else:
                qs = qs.filter(models.Q(test__title__icontains=t_clean) | models.Q(test__course_unit__code__iexact=t_clean))

        atype = request.query_params.get('type') or request.query_params.get('assessment_type')
        if atype and str(atype).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            if str(atype).strip().lower() == 'exam':
                qs = qs.filter(exam__isnull=False)
            elif str(atype).strip().lower() == 'test':
                qs = qs.filter(test__isnull=False)

        date_from = request.query_params.get('date_from') or request.query_params.get('start_date')
        if date_from and str(date_from).strip():
            try:
                d_from = datetime.strptime(str(date_from).strip()[:10], '%Y-%m-%d').date()
                dt_from = timezone.make_aware(datetime.combine(d_from, dt_time.min), timezone.get_current_timezone())
                qs = qs.filter(captured_at__gte=dt_from)
            except (ValueError, TypeError):
                pass

        date_to = request.query_params.get('date_to') or request.query_params.get('end_date')
        if date_to and str(date_to).strip():
            try:
                d_to = datetime.strptime(str(date_to).strip()[:10], '%Y-%m-%d').date()
                dt_to = timezone.make_aware(datetime.combine(d_to, dt_time.max), timezone.get_current_timezone())
                qs = qs.filter(captured_at__lte=dt_to)
            except (ValueError, TypeError):
                pass

        cam_state = request.query_params.get('camera_state')
        if cam_state and str(cam_state).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            qs = qs.filter(camera_state__iexact=str(cam_state).strip())

        student_param = request.query_params.get('student_id') or request.query_params.get('student')
        if student_param and str(student_param).strip().isdigit():
            qs = qs.filter(student_id=int(str(student_param).strip()))

        attempt_param = request.query_params.get('attempt_id')
        if attempt_param and str(attempt_param).strip().isdigit():
            qs = qs.filter(attempt_id=int(str(attempt_param).strip()))

        prune_status = (request.query_params.get('prune_status') or '').strip().lower()
        if prune_status and prune_status not in ['all', 'none', 'null', 'undefined']:
            now_dt = timezone.now()
            setting = ProctoringSetting.objects.filter(id=1).first()
            r_days = getattr(setting, 'snapshot_retention_days', 30)
            if r_days is None:
                r_days = 30
            if prune_status == 'with_prune_date':
                if r_days > 0:
                    qs = qs.filter(models.Q(prune_at__isnull=False) | models.Q(captured_at__isnull=False))
                else:
                    qs = qs.filter(prune_at__isnull=False)
            elif prune_status == 'explicit_prune_date':
                qs = qs.filter(prune_at__isnull=False)
            elif prune_status == 'pinned':
                qs = qs.filter(prune_at__isnull=True)
            elif prune_status == 'expiring_soon':
                soon_cutoff = now_dt + timezone.timedelta(days=7)
                exp_q = models.Q(prune_at__isnull=False, prune_at__lte=soon_cutoff)
                if r_days > 0:
                    cap_cutoff = soon_cutoff - timezone.timedelta(days=r_days)
                    exp_q |= models.Q(prune_at__isnull=True, captured_at__lte=cap_cutoff)
                qs = qs.filter(exp_q)
            elif prune_status == 'due':
                due_q = models.Q(prune_at__isnull=False, prune_at__lte=now_dt)
                if r_days > 0:
                    cap_due = now_dt - timezone.timedelta(days=r_days)
                    due_q |= models.Q(prune_at__isnull=True, captured_at__lte=cap_due)
                qs = qs.filter(due_q)
            elif prune_status == 'flagged':
                qs = qs.filter(
                    models.Q(is_camera_active=False) |
                    models.Q(camera_state__in=['camera_off', 'camera_blocked', 'face_not_visible']) |
                    models.Q(tab_switches_count__gt=0) |
                    (models.Q(flag_reason__isnull=False) & ~models.Q(flag_reason=''))
                )

        search = request.query_params.get('search')
        if search and str(search).strip():
            s_term = str(search).strip()
            s_q = (
                models.Q(student__first_name__icontains=s_term) |
                models.Q(student__last_name__icontains=s_term) |
                models.Q(student__username__icontains=s_term) |
                models.Q(student__reg_number__icontains=s_term) |
                models.Q(exam__title__icontains=s_term) |
                models.Q(test__title__icontains=s_term) |
                models.Q(exam__course_unit__name__icontains=s_term) |
                models.Q(test__course_unit__name__icontains=s_term) |
                models.Q(flag_reason__icontains=s_term)
            )
            cleaned_id = s_term.lstrip('#').strip()
            if cleaned_id.isdigit():
                s_q |= models.Q(id=int(cleaned_id)) | models.Q(attempt_id=int(cleaned_id))
            qs = qs.filter(s_q)

        return qs

    def get_queryset(self):
        user = self.request.user
        qs = ProctorSnapshot.objects.select_related(
            'student', 'test', 'exam', 'student__faculty',
            'test__course', 'test__course__faculty', 'test__course_unit',
            'exam__course', 'exam__course__faculty', 'exam__course_unit'
        ).all().order_by('-captured_at')
        if not user or not user.is_authenticated:
            return qs.none()
        if user.role == 'student':
            qs = qs.filter(student=user)
        elif user.role == 'lecturer':
            assigned_units = CourseUnit.objects.filter(models.Q(lecturers=user) | models.Q(id__in=user.assigned_course_units.all()))
            assigned_courses = get_user_scoped_courses(user)
            qs = qs.filter(
                models.Q(test__lecturer=user) |
                models.Q(exam__lecturer=user) |
                models.Q(test__course_unit__in=assigned_units) |
                models.Q(exam__course_unit__in=assigned_units) |
                models.Q(test__additional_course_units__in=assigned_units) |
                models.Q(exam__additional_course_units__in=assigned_units) |
                models.Q(test__course_unit__lecturers=user) |
                models.Q(exam__course_unit__lecturers=user) |
                models.Q(test__course__in=assigned_courses) |
                models.Q(exam__course__in=assigned_courses) |
                models.Q(test__additional_courses__in=assigned_courses) |
                models.Q(exam__additional_courses__in=assigned_courses) |
                models.Q(exam__timetables__invigilator=user) |
                models.Q(exam__timetables__lecturer=user)
            ).distinct()
        elif user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            if not assigned_facs.exists():
                return qs.none()
            qs = qs.filter(
                models.Q(test__course__faculty__in=assigned_facs) |
                models.Q(exam__course__faculty__in=assigned_facs) |
                models.Q(test__course_unit__course__faculty__in=assigned_facs) |
                models.Q(exam__course_unit__course__faculty__in=assigned_facs) |
                models.Q(test__additional_courses__faculty__in=assigned_facs) |
                models.Q(exam__additional_courses__faculty__in=assigned_facs) |
                models.Q(student__faculty__in=assigned_facs)
            ).distinct()

        # Faculty filtering
        faculty_param = self.request.query_params.get('faculties') or self.request.query_params.get('faculty')
        if faculty_param and str(faculty_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            f_items = [x.strip() for x in str(faculty_param).split(',') if x.strip()]
            f_q = models.Q()
            for item in f_items:
                if item.isdigit():
                    fid = int(item)
                    f_q |= (
                        models.Q(test__course__faculty_id=fid) |
                        models.Q(exam__course__faculty_id=fid) |
                        models.Q(test__course_unit__course__faculty_id=fid) |
                        models.Q(exam__course_unit__course__faculty_id=fid) |
                        models.Q(student__faculty_id=fid)
                    )
                else:
                    f_q |= (
                        models.Q(test__course__faculty__code__iexact=item) |
                        models.Q(exam__course__faculty__code__iexact=item) |
                        models.Q(test__course_unit__course__faculty__code__iexact=item) |
                        models.Q(exam__course_unit__course__faculty__code__iexact=item) |
                        models.Q(student__faculty__code__iexact=item)
                    )
            qs = qs.filter(f_q)

        # Course filtering
        course_param = self.request.query_params.get('courses') or self.request.query_params.get('course')
        if course_param and str(course_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            c_items = [x.strip() for x in str(course_param).split(',') if x.strip()]
            c_q = models.Q()
            for item in c_items:
                if item.isdigit():
                    cid = int(item)
                    c_q |= models.Q(exam__course_id=cid) | models.Q(test__course_id=cid) | models.Q(exam__additional_courses__id=cid)
                else:
                    c_q |= models.Q(exam__course__code__iexact=item) | models.Q(test__course__code__iexact=item) | models.Q(exam__additional_courses__code__iexact=item)
            qs = qs.filter(c_q)

        # Course Unit filtering
        course_unit_param = self.request.query_params.get('course_units') or self.request.query_params.get('course_unit') or self.request.query_params.get('unit')
        if course_unit_param and str(course_unit_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            cu_items = [x.strip() for x in str(course_unit_param).split(',') if x.strip()]
            cu_q = models.Q()
            for item in cu_items:
                if item.isdigit():
                    c_uid = int(item)
                    cu_q |= models.Q(exam__course_unit_id=c_uid) | models.Q(test__course_unit_id=c_uid)
                else:
                    cu_q |= (
                        models.Q(exam__course_unit__code__iexact=item) |
                        models.Q(exam__course_unit__name__icontains=item) |
                        models.Q(test__course_unit__code__iexact=item) |
                        models.Q(test__course_unit__name__icontains=item)
                    )
            qs = qs.filter(cu_q)

        return self._apply_date_and_exam_filters(qs, self.request)

    def _record_attempt_camera_event(
        self, student, exam_obj=None, test_obj=None, attempt_id=None,
        camera_state='camera_on', is_camera_active=True, is_mic_active=True, details='', force_log=False
    ):
        """
        Attaches camera/microphone/visibility states and proctoring violations to the active
        ExamAttempt or TestAttempt (for scorecard summaries and lecturer grading) and logs SystemLog.
        """
        now = timezone.now()
        now_eat = timezone.localtime(now).strftime('%Y-%m-%d %H:%M:%S EAT')
        normalized_state = (camera_state or ('camera_on' if is_camera_active else 'camera_off')).strip().lower()
        violation_states = {'camera_off', 'camera_blocked', 'face_not_visible', 'mic_off'}
        is_violation = normalized_state in violation_states or not is_camera_active

        attempt = None
        if exam_obj or (attempt_id and not test_obj):
            if attempt_id:
                attempt = ExamAttempt.objects.filter(id=attempt_id, student=student).first()
            if not attempt and exam_obj:
                attempt = ExamAttempt.objects.filter(exam=exam_obj, student=student, completed_at__isnull=True).order_by('-started_at').first()
        if not attempt and (test_obj or attempt_id):
            if attempt_id:
                attempt = TestAttempt.objects.filter(id=attempt_id, student=student).first()
            if not attempt and test_obj:
                attempt = TestAttempt.objects.filter(test=test_obj, student=student, completed_at__isnull=True).order_by('-started_at').first()

        should_append_event = False
        prev_state = (getattr(attempt, 'camera_state', 'unknown') or 'unknown').strip().lower() if attempt else 'unknown'

        if attempt:
            events = list(attempt.camera_events or [])
            # Record every real state transition (e.g. camera_on -> face_not_visible -> camera_on -> face_not_visible),
            # or an explicitly flagged new incident, without artificially inflating counts via periodic heartbeats.
            if normalized_state != prev_state or not events or force_log:
                # Avoid duplicate consecutive heartbeat log if exact same state was logged within last 2 seconds
                if force_log and events and (events[-1].get('state') or '').lower() == normalized_state:
                    last_ts = events[-1].get('ts_epoch')
                    if last_ts and (now.timestamp() - float(last_ts)) < 2:
                        should_append_event = False
                    else:
                        should_append_event = True
                elif normalized_state != prev_state or not events:
                    should_append_event = True

            default_details = {
                'camera_off': 'Candidate attempted assessment with camera/microphone OFF (proctoring violation — subject to penalty or disqualification).',
                'camera_blocked': 'Camera obstruction detected (e.g. masking tape, privacy cover, or blocked lens) during assessment.',
                'face_not_visible': 'No face detected / candidate face not visible in webcam frame (camera turned away or candidate out of view) during assessment.',
                'mic_off': 'Candidate microphone disabled or muted during proctored assessment.',
                'camera_on': 'Candidate webcam active and face visibility verified.',
            }
            event_detail = (details or '').strip() or default_details.get(normalized_state, f'Camera state: {normalized_state}')

            update_fields = []
            if attempt.camera_state != normalized_state:
                attempt.camera_state = normalized_state
                update_fields.append('camera_state')

            if should_append_event:
                from .middleware import get_current_client_ip
                events.append({
                    'timestamp': now_eat,
                    'timestamp_iso': now.isoformat(),
                    'ts_epoch': int(now.timestamp()),
                    'state': normalized_state,
                    'is_camera_active': bool(is_camera_active),
                    'is_mic_active': bool(is_mic_active),
                    'severity': 'WARNING' if is_violation else 'INFO',
                    'details': event_detail,
                    'ip_address': get_current_client_ip(),
                })
                attempt.camera_events = events
                update_fields.append('camera_events')
                if is_violation:
                    # Derive exact total from recorded violation events so counts never drift or inflate
                    attempt.camera_violation_count = sum(
                        1 for e in events if (e.get('state') or '').lower() in violation_states
                    )
                    update_fields.append('camera_violation_count')

            if update_fields:
                attempt.save(update_fields=update_fields)
        elif force_log:
            should_append_event = True

        if should_append_event:
            paper_label = exam_obj.title if exam_obj else (test_obj.title if test_obj else 'Assessment')
            action_map = {
                'camera_off': 'PROCTORING_CAMERA_OFF_VIOLATION',
                'camera_blocked': 'PROCTORING_CAMERA_BLOCKED_VIOLATION',
                'face_not_visible': 'PROCTORING_FACE_NOT_VISIBLE_VIOLATION',
                'mic_off': 'PROCTORING_MIC_OFF_NOTICE',
                'camera_on': 'PROCTORING_CAMERA_STATE_ON',
            }
            sys_action = action_map.get(normalized_state, 'PROCTORING_CAMERA_EVENT')
            sys_level = 'WARNING' if is_violation else 'AUDIT'
            full_detail = (
                f"[{paper_label}] Candidate {student.username} ({student.get_full_name() or student.username}): "
                f"{(details or '').strip() or normalized_state.replace('_', ' ').title()}"
            )
            log_system_event(student, sys_action, level=sys_level, details=full_detail)

        return attempt

    @action(detail=False, methods=['post'])
    def log_camera_state(self, request):
        """
        Records explicit student camera/microphone/visibility states & violations
        (e.g., continuing with camera off, camera blocked with tape/cover, face turned away).
        """
        student = request.user
        test_id = request.data.get('test_id')
        exam_id = request.data.get('exam_id')
        attempt_id = request.data.get('attempt_id')
        camera_state = (request.data.get('camera_state') or 'camera_off').strip().lower()
        is_camera_active = bool(request.data.get('is_camera_active', camera_state == 'camera_on'))
        is_mic_active = bool(request.data.get('is_mic_active', is_camera_active))
        details = (request.data.get('details') or request.data.get('reason') or '').strip()
        image_data = request.data.get('image_data') or ''

        test_obj = Test.objects.filter(id=test_id).first() if test_id else None
        exam_obj = Exam.objects.filter(id=exam_id).first() if exam_id else None
        assessment_type = 'exam' if exam_obj else ('test' if test_obj else (request.data.get('assessment_type') or 'exam'))

        attempt = self._record_attempt_camera_event(
            student=student,
            exam_obj=exam_obj,
            test_obj=test_obj,
            attempt_id=attempt_id,
            camera_state=camera_state,
            is_camera_active=is_camera_active,
            is_mic_active=is_mic_active,
            details=details,
            force_log=True,
        )
        resolved_attempt_id = attempt.id if attempt else attempt_id

        # Also create a ProctorSnapshot record for live feeds & proctoring exports
        snapshot = ProctorSnapshot.objects.create(
            student=student,
            test=test_obj,
            exam=exam_obj,
            attempt_id=resolved_attempt_id,
            assessment_type=assessment_type,
            image_data=image_data,
            tab_switches_count=int(request.data.get('tab_switches', getattr(attempt, 'tab_switches_count', 0) or 0)),
            is_camera_active=is_camera_active,
            is_mic_active=is_mic_active,
            camera_state=camera_state,
            flag_reason=details[:250] if details else (None if camera_state == 'camera_on' else f"Proctoring Violation: {camera_state.replace('_', ' ').title()}")
        )

        events_now = list(getattr(attempt, 'camera_events', []) or []) if attempt else []
        return Response({
            'detail': 'Camera state logged.',
            'camera_state': camera_state,
            'camera_on_incidents': sum(1 for e in events_now if (e.get('state') or '').lower() == 'camera_on'),
            'camera_off_incidents': sum(1 for e in events_now if (e.get('state') or '').lower() in ['camera_off', 'mic_off']),
            'camera_blocked_incidents': sum(1 for e in events_now if (e.get('state') or '').lower() == 'camera_blocked'),
            'face_not_visible_incidents': sum(1 for e in events_now if (e.get('state') or '').lower() == 'face_not_visible'),
            'camera_violation_count': getattr(attempt, 'camera_violation_count', 0) if attempt else 0,
            'snapshot_id': snapshot.id,
            'ip_address': snapshot.ip_address,
        }, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'])
    def log_telemetry(self, request):
        """
        Records student inactivity, network disconnection/reconnection, and progress checkpoint
        telemetry events with accurate server-side EAT timestamps and real client IP addresses.
        """
        student = request.user
        assessment_type = (request.data.get('assessment_type') or 'exam').strip().lower()
        exam_id = request.data.get('exam_id')
        test_id = request.data.get('test_id')
        attempt_id = request.data.get('attempt_id')
        answered_count = request.data.get('answered_count')
        events = request.data.get('events')
        if not isinstance(events, list):
            events = [{
                'event_type': request.data.get('event_type') or 'PROGRESS',
                'details': request.data.get('details') or '',
                'idle_seconds': request.data.get('idle_seconds'),
                'offline_duration_seconds': request.data.get('offline_duration_seconds'),
                'answered_count': answered_count,
                'client_timestamp': request.data.get('client_timestamp'),
            }]

        paper_title = 'Assessment'
        if assessment_type == 'exam' and exam_id:
            ex = Exam.objects.filter(id=exam_id).first()
            if ex:
                paper_title = ex.title
        elif test_id:
            ts = Test.objects.filter(id=test_id).first()
            if ts:
                paper_title = ts.title

        logged_count = _log_assessment_telemetry_events(
            user=student,
            assessment_type=assessment_type,
            paper_title=paper_title,
            attempt_id=attempt_id or 0,
            events=events,
            answered_count=answered_count,
        )
        from .middleware import get_current_client_ip
        return Response({
            'status': 'telemetry_logged',
            'logged_count': logged_count,
            'server_time_eat': timezone.localtime(timezone.now()).strftime('%Y-%m-%d %H:%M:%S EAT'),
            'ip_address': get_current_client_ip(),
        }, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'])
    def stream_snapshot(self, request):
        student = request.user
        image_data = request.data.get('image_data') or ''
        test_id = request.data.get('test_id')
        exam_id = request.data.get('exam_id')
        tab_switches = int(request.data.get('tab_switches', 0))
        is_camera_active = bool(request.data.get('is_camera_active', True))
        is_mic_active = bool(request.data.get('is_mic_active', is_camera_active))
        camera_state = (request.data.get('camera_state') or ('camera_on' if is_camera_active else 'camera_off')).strip().lower()
        flag_reason = request.data.get('flag_reason', None)

        if not image_data and is_camera_active and camera_state == 'camera_on':
            return Response({'detail': 'image_data string is required when camera is active.'}, status=status.HTTP_400_BAD_REQUEST)

        test_obj = Test.objects.filter(id=test_id).first() if test_id else None
        exam_obj = Exam.objects.filter(id=exam_id).first() if exam_id else None
        attempt_id = request.data.get('attempt_id')
        assessment_type = (request.data.get('assessment_type') or '').strip().lower()
        if not assessment_type:
            assessment_type = 'exam' if exam_obj else ('test' if test_obj else 'exam')
        if not attempt_id:
            if exam_obj:
                att = ExamAttempt.objects.filter(exam=exam_obj, student=student, completed_at__isnull=True).first()
                if att:
                    attempt_id = att.id
            elif test_obj:
                att = TestAttempt.objects.filter(test=test_obj, student=student, completed_at__isnull=True).first()
                if att:
                    attempt_id = att.id

        snapshot = ProctorSnapshot.objects.create(
            student=student,
            test=test_obj,
            exam=exam_obj,
            attempt_id=attempt_id,
            assessment_type=assessment_type,
            image_data=image_data,
            tab_switches_count=tab_switches,
            is_camera_active=is_camera_active,
            is_mic_active=is_mic_active,
            camera_state=camera_state,
            flag_reason=flag_reason
        )

        # Sync camera state and violations onto the active attempt for scorecard & grading
        self._record_attempt_camera_event(
            student=student,
            exam_obj=exam_obj,
            test_obj=test_obj,
            attempt_id=attempt_id,
            camera_state=camera_state,
            is_camera_active=is_camera_active,
            is_mic_active=is_mic_active,
            details=flag_reason or '',
            force_log=False,
        )

        if not is_camera_active or camera_state in ['camera_off', 'camera_blocked', 'face_not_visible'] or tab_switches >= 3:
            log_system_event(
                student,
                "PROCTORING_FLAGGED",
                level="WARNING",
                details=f"Candidate proctoring flag ({camera_state}, camera_active={is_camera_active}, tab_switches={tab_switches}): {flag_reason or 'Flagged during assessment'}."
            )

        # Periodically enforce snapshot retention window
        cleanup_expired_proctor_snapshots()

        unack_msgs = ProctorMessage.objects.filter(student=student, is_acknowledged=False).order_by('-created_at')
        serialized_data = ProctorSnapshotSerializer(snapshot).data
        serialized_data['active_warnings'] = ProctorMessageSerializer(unack_msgs, many=True).data
        return Response(serialized_data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'])
    def log_tab_switch(self, request):
        student = request.user
        test_id = request.data.get('test_id')
        exam_id = request.data.get('exam_id')
        attempt_id = request.data.get('attempt_id')
        current_switches = int(request.data.get('tab_switches', 1))
        title = request.data.get('title', 'Assessment')

        if exam_id:
            att = ExamAttempt.objects.filter(id=attempt_id, student=student).first() if attempt_id else ExamAttempt.objects.filter(exam_id=exam_id, student=student, completed_at__isnull=True).first()
            if att:
                att.tab_switches_count = max(att.tab_switches_count, current_switches)
                att.save(update_fields=['tab_switches_count'])
        elif test_id:
            att = TestAttempt.objects.filter(id=attempt_id, student=student).first() if attempt_id else TestAttempt.objects.filter(test_id=test_id, student=student, completed_at__isnull=True).first()
            if att:
                att.tab_switches_count = max(att.tab_switches_count, current_switches)
                att.save(update_fields=['tab_switches_count'])
        elif attempt_id:
            att = ExamAttempt.objects.filter(id=attempt_id, student=student).first() or TestAttempt.objects.filter(id=attempt_id, student=student).first()
            if att:
                att.tab_switches_count = max(att.tab_switches_count, current_switches)
                att.save(update_fields=['tab_switches_count'])

        setting = ProctoringSetting.objects.filter(id=1).first()
        auto_submit_enabled = setting.auto_submit_on_tab_switch if setting else True
        msg = f"Candidate {student.username} ({student.get_full_name() or student.username}) switched browser tab/window during {title}. Tab Switch #{current_switches} logged (Auto-submit policy: {'ACTIVE' if auto_submit_enabled else 'DISABLED'})."
        log_system_event(student, "TAB_SWITCH_SECURITY_ALERT", level="WARNING", details=msg)
        return Response({
            'detail': msg,
            'tab_switches': current_switches,
            'auto_submit_on_tab_switch': auto_submit_enabled
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'])
    def live_feeds(self, request):
        cleanup_expired_proctor_snapshots()
        latest_snapshots = []
        candidates_seen = set()
        recent_cutoff = timezone.now() - timezone.timedelta(minutes=30)
        
        qs = self.get_queryset().filter(captured_at__gte=recent_cutoff).select_related(
            'student', 'test', 'exam', 'student__faculty',
            'test__course', 'test__course_unit',
            'exam__course', 'exam__course_unit'
        ).order_by('-captured_at')

        # Filter by assessment type
        atype = request.query_params.get('type') or request.query_params.get('assessment_type')
        if atype:
            if atype.lower() == 'exam':
                qs = qs.filter(exam__isnull=False)
            elif atype.lower() == 'test':
                qs = qs.filter(test__isnull=False)

        # Filter by faculty
        faculty_param = request.query_params.get('faculties') or request.query_params.get('faculty')
        if faculty_param and str(faculty_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            f_items = [x.strip() for x in str(faculty_param).split(',') if x.strip()]
            f_q = models.Q()
            for item in f_items:
                if item.isdigit():
                    fid = int(item)
                    f_q |= models.Q(test__course__faculty_id=fid) | models.Q(exam__course__faculty_id=fid) | models.Q(student__faculty_id=fid)
                else:
                    f_q |= models.Q(test__course__faculty__code__iexact=item) | models.Q(exam__course__faculty__code__iexact=item) | models.Q(student__faculty__code__iexact=item)
            qs = qs.filter(f_q)

        # Filter by course
        course_param = request.query_params.get('courses') or request.query_params.get('course')
        if course_param and str(course_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            c_items = [x.strip() for x in str(course_param).split(',') if x.strip()]
            c_q = models.Q()
            for item in c_items:
                if item.isdigit():
                    cid = int(item)
                    c_q |= models.Q(exam__course_id=cid) | models.Q(test__course_id=cid) | models.Q(exam__additional_courses__id=cid)
                else:
                    c_q |= models.Q(exam__course__code__iexact=item) | models.Q(test__course__code__iexact=item) | models.Q(exam__additional_courses__code__iexact=item)
            qs = qs.filter(c_q)

        # Filter by course unit
        course_unit_param = request.query_params.get('course_units') or request.query_params.get('course_unit') or request.query_params.get('unit')
        if course_unit_param and str(course_unit_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            cu_items = [x.strip() for x in str(course_unit_param).split(',') if x.strip()]
            cu_q = models.Q()
            for item in cu_items:
                if item.isdigit():
                    c_uid = int(item)
                    cu_q |= models.Q(exam__course_unit_id=c_uid) | models.Q(test__course_unit_id=c_uid)
                else:
                    cu_q |= (
                        models.Q(exam__course_unit__code__iexact=item) |
                        models.Q(exam__course_unit__name__icontains=item) |
                        models.Q(test__course_unit__code__iexact=item) |
                        models.Q(test__course_unit__name__icontains=item)
                    )
            qs = qs.filter(cu_q)

        # Search parameter
        search = request.query_params.get('search')
        if search and search.strip():
            s_term = search.strip()
            qs = qs.filter(
                models.Q(student__first_name__icontains=s_term) |
                models.Q(student__last_name__icontains=s_term) |
                models.Q(student__username__icontains=s_term) |
                models.Q(student__reg_number__icontains=s_term) |
                models.Q(exam__title__icontains=s_term) |
                models.Q(test__title__icontains=s_term) |
                models.Q(exam__course_unit__name__icontains=s_term) |
                models.Q(test__course_unit__name__icontains=s_term)
            )

        for snap in qs:
            key = (snap.student_id, snap.exam_id, snap.test_id)
            if key not in candidates_seen:
                candidates_seen.add(key)
                latest_snapshots.append(snap)

        return Response(ProctorSnapshotSerializer(latest_snapshots, many=True).data)

    @action(detail=False, methods=['post'])
    def issue_warning(self, request):
        student_id = request.data.get('student_id') or request.data.get('candidate_id')
        warning_msg = request.data.get('message', 'Exam Officer Alert: Please ensure your face is visible on webcam.')
        action_type = request.data.get('action') or request.data.get('action_type', 'warning')
        exam_id = request.data.get('exam_id')
        test_id = request.data.get('test_id')

        try:
            student = User.objects.get(id=student_id, role='student')
            msg_obj = ProctorMessage.objects.create(
                student=student,
                proctor=request.user,
                action_type=action_type,
                message=warning_msg,
                exam_id=exam_id if exam_id else None,
                test_id=test_id if test_id else None,
            )
            create_notification(
                recipient=student,
                sender=request.user,
                title="⚠️ Live Proctor Warning" if action_type == 'warning' else "🛑 Exam Attempt Terminated",
                message=warning_msg,
                notification_type='proctor_warning',
                metadata={'action_type': action_type, 'message_id': msg_obj.id}
            )

            if action_type == 'terminate':
                now = timezone.now()
                # Terminate active unsubmitted exam or test attempts for this candidate
                ExamAttempt.objects.filter(student=student, completed_at__isnull=True).update(completed_at=now)
                TestAttempt.objects.filter(student=student, completed_at__isnull=True).update(completed_at=now)
                log_system_event(request.user, "PROCTOR_ATTEMPT_TERMINATED", level="AUDIT", details=f"Terminated exam attempt for student {student.username}. Reason: {warning_msg}")
                return Response({'detail': f'Terminated exam attempt for {student.username}.', 'action': 'terminate', 'message_id': msg_obj.id})
            else:
                log_system_event(request.user, "PROCTOR_WARNING_ISSUED", level="WARNING", details=f"Issued proctor warning to {student.username}: {warning_msg}")
                return Response({'detail': f'Warning issued to candidate {student.username}.', 'action': 'warning', 'message_id': msg_obj.id})
        except User.DoesNotExist:
            return Response({'detail': 'Student not found.'}, status=status.HTTP_404_NOT_FOUND)

    @action(detail=False, methods=['get'])
    def active_warnings(self, request):
        student = request.user
        unack = ProctorMessage.objects.filter(student=student, is_acknowledged=False).order_by('-created_at')
        return Response({'active_warnings': ProctorMessageSerializer(unack, many=True).data})

    @action(detail=False, methods=['post'])
    def acknowledge_warning(self, request):
        student = request.user
        message_id = request.data.get('message_id')
        now = timezone.now()
        if message_id:
            ProctorMessage.objects.filter(id=message_id, student=student).update(is_acknowledged=True, acknowledged_at=now)
        else:
            ProctorMessage.objects.filter(student=student, is_acknowledged=False).update(is_acknowledged=True, acknowledged_at=now)
        return Response({'detail': 'Warning acknowledged.'})

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated, IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsDean])
    def delete_snapshots(self, request):
        user = request.user
        raw_ids = request.data.get('snapshot_ids')
        if not raw_ids and hasattr(request.data, 'getlist'):
            raw_ids = request.data.getlist('snapshot_ids')
        if isinstance(raw_ids, (int, str)):
            snapshot_ids = [raw_ids]
        elif isinstance(raw_ids, list):
            snapshot_ids = raw_ids
        else:
            snapshot_ids = []
        exam_id = request.data.get('exam_id')
        test_id = request.data.get('test_id')
        student_id = request.data.get('student_id')
        delete_expired = bool(request.data.get('delete_expired', False))

        qs = self.get_queryset()
        if delete_expired:
            now_dt = timezone.now()
            setting = ProctoringSetting.objects.filter(id=1).first()
            retention_days = getattr(setting, 'snapshot_retention_days', 30)
            if retention_days is None:
                retention_days = 30
            exp_q = models.Q(prune_at__isnull=False, prune_at__lte=now_dt)
            if retention_days > 0:
                cutoff = now_dt - timezone.timedelta(days=retention_days)
                exp_q |= models.Q(prune_at__isnull=True, captured_at__lt=cutoff)
            qs = qs.filter(exp_q)
        elif snapshot_ids:
            qs = qs.filter(id__in=snapshot_ids)
        elif exam_id:
            qs = qs.filter(exam_id=exam_id)
            if student_id:
                qs = qs.filter(student_id=student_id)
        elif test_id:
            qs = qs.filter(test_id=test_id)
            if student_id:
                qs = qs.filter(student_id=student_id)
        elif student_id:
            qs = qs.filter(student_id=student_id)
        else:
            return Response({'detail': 'Please provide snapshot_ids, exam_id, test_id, student_id, or set delete_expired=True.'}, status=status.HTTP_400_BAD_REQUEST)

        count = qs.count()
        qs.delete()
        log_system_event(user, "PROCTOR_SNAPSHOTS_DELETED", level="AUDIT", details=f"Deleted {count} proctor snapshot(s) manually by {user.username} ({user.role}).")
        return Response({'detail': f'Successfully deleted {count} snapshot(s).', 'deleted_count': count}, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], permission_classes=[permissions.IsAuthenticated, IsStaffUser])
    def candidate_snapshots(self, request):
        qs = self.get_queryset()
        student_id = request.query_params.get('student_id')
        attempt_id = request.query_params.get('attempt_id')
        exam_id = request.query_params.get('exam_id')
        test_id = request.query_params.get('test_id')
        atype = request.query_params.get('assessment_type')

        if student_id:
            qs = qs.filter(student_id=student_id)
        if attempt_id:
            qs = qs.filter(attempt_id=attempt_id)
        if exam_id:
            qs = qs.filter(exam_id=exam_id)
        if test_id:
            qs = qs.filter(test_id=test_id)
        if atype:
            qs = qs.filter(assessment_type__iexact=atype.strip())

        limit = int(request.query_params.get('limit', 100))
        snapshots = qs[:limit]
        setting = ProctoringSetting.objects.filter(id=1).first()
        r_days = getattr(setting, 'snapshot_retention_days', 30)
        if r_days is None:
            r_days = 30
        return Response(ProctorSnapshotSerializer(snapshots, many=True, context={'request': request, 'retention_days': r_days}).data)

    @action(detail=False, methods=['get'], url_path='archive', permission_classes=[permissions.IsAuthenticated, IsStaffUser])
    def archive(self, request):
        """
        Paginated, role-scoped browser of ALL proctoring snapshots stored in the database
        (not limited to last 30 minutes), exposing individual prune dates, camera states, and violation flags.
        """
        import math

        qs = self.get_queryset()
        setting = ProctoringSetting.objects.filter(id=1).first()
        r_days = getattr(setting, 'snapshot_retention_days', 30)
        if r_days is None:
            r_days = 30

        try:
            page = max(1, int(request.query_params.get('page', 1)))
        except (ValueError, TypeError):
            page = 1
        try:
            page_size = min(100, max(1, int(request.query_params.get('page_size', 24))))
        except (ValueError, TypeError):
            page_size = 24

        now_dt = timezone.now()
        soon_cutoff = now_dt + timezone.timedelta(days=7)

        total_count = qs.count()
        if r_days > 0:
            with_prune_date_count = total_count
            expiring_soon_q = models.Q(prune_at__isnull=False, prune_at__lte=soon_cutoff) | models.Q(
                prune_at__isnull=True, captured_at__lte=soon_cutoff - timezone.timedelta(days=r_days)
            )
        else:
            with_prune_date_count = qs.filter(prune_at__isnull=False).count()
            expiring_soon_q = models.Q(prune_at__isnull=False, prune_at__lte=soon_cutoff)

        expiring_soon_count = qs.filter(expiring_soon_q).count()
        flagged_count = qs.filter(
            models.Q(is_camera_active=False) |
            models.Q(camera_state__in=['camera_off', 'camera_blocked', 'face_not_visible']) |
            models.Q(tab_switches_count__gt=0) |
            (models.Q(flag_reason__isnull=False) & ~models.Q(flag_reason=''))
        ).count()

        total_pages = max(1, int(math.ceil(total_count / float(page_size)))) if total_count > 0 else 1
        safe_page = min(page, total_pages)
        offset = (safe_page - 1) * page_size
        page_items = list(qs[offset:offset + page_size])

        serialized = ProctorSnapshotSerializer(
            page_items, many=True, context={'request': request, 'retention_days': r_days}
        ).data

        return Response({
            'count': total_count,
            'page': safe_page,
            'page_size': page_size,
            'total_pages': total_pages,
            'retention_days': r_days,
            'with_prune_date_count': with_prune_date_count,
            'expiring_soon_count': expiring_soon_count,
            'flagged_count': flagged_count,
            'results': serialized,
        })

    @action(detail=True, methods=['post', 'patch'], url_path='update_prune_date', permission_classes=[permissions.IsAuthenticated, IsAdmin | IsPlatformCoordinator | IsFacultyAdmin | IsDean])
    def update_prune_date(self, request, pk=None):
        """
        Updates or clears (pins indefinitely) the scheduled prune_at date on an individual stored snapshot.
        """
        from datetime import datetime, time as dt_time

        snap = self.get_object()
        pin = bool(request.data.get('pin', False))
        raw_prune = request.data.get('prune_at')

        if pin or raw_prune in [None, '', 'null']:
            snap.prune_at = None
            snap.save(update_fields=['prune_at'])
            log_system_event(
                request.user,
                "PROCTOR_SNAPSHOT_PINNED",
                level="AUDIT",
                details=f"{request.user.username} cleared prune_at (pinned) snapshot #{snap.id} for student {snap.student.username}."
            )
        else:
            parsed_dt = None
            raw_str = str(raw_prune).strip()
            try:
                if len(raw_str) == 10:
                    d_obj = datetime.strptime(raw_str, '%Y-%m-%d').date()
                    parsed_dt = timezone.make_aware(datetime.combine(d_obj, dt_time(23, 59, 59)), timezone.get_current_timezone())
                else:
                    from django.utils.dateparse import parse_datetime
                    parsed_dt = parse_datetime(raw_str)
                    if parsed_dt and timezone.is_naive(parsed_dt):
                        parsed_dt = timezone.make_aware(parsed_dt, timezone.get_current_timezone())
            except Exception:
                parsed_dt = None

            if not parsed_dt:
                return Response({'detail': 'Invalid prune_at date format. Use YYYY-MM-DD or ISO-8601 datetime.'}, status=status.HTTP_400_BAD_REQUEST)

            snap.prune_at = parsed_dt
            snap.save(update_fields=['prune_at'])
            log_system_event(
                request.user,
                "PROCTOR_SNAPSHOT_PRUNE_DATE_UPDATED",
                level="AUDIT",
                details=f"{request.user.username} updated prune date of snapshot #{snap.id} ({snap.student.username}) to {timezone.localtime(parsed_dt).strftime('%Y-%m-%d %H:%M:%S EAT')}."
            )

        return Response(ProctorSnapshotSerializer(snap, context={'request': request}).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['get'], url_path='download_image', permission_classes=[permissions.AllowAny])
    def download_image(self, request, pk=None):
        """
        Downloads an individual proctoring snapshot image from the database (permission-checked & scoped).
        """
        import base64
        import re

        user = self._authenticate_export_staff(request)
        if not user:
            return Response({'detail': 'Authentication credentials were not provided or unauthorized.'}, status=status.HTTP_401_UNAUTHORIZED)

        snap = self.get_queryset().filter(pk=pk).first()
        if not snap:
            return Response({'detail': 'Snapshot not found or not within your authorized scope.'}, status=status.HTTP_404_NOT_FOUND)

        img_raw = (snap.image_data or '').strip()
        if not img_raw:
            return Response({'detail': 'This snapshot record has no image payload (e.g. camera was off).'}, status=status.HTTP_404_NOT_FOUND)

        ext = 'jpg'
        content_type = 'image/jpeg'
        b64_payload = img_raw
        if img_raw.startswith('data:'):
            header, _, b64_payload = img_raw.partition(',')
            if 'image/png' in header.lower():
                ext = 'png'
                content_type = 'image/png'
            elif 'image/webp' in header.lower():
                ext = 'webp'
                content_type = 'image/webp'

        try:
            img_bytes = base64.b64decode(b64_payload)
        except Exception:
            return Response({'detail': 'Stored snapshot image payload is invalid.'}, status=status.HTTP_400_BAD_REQUEST)

        safe_user = re.sub(r'[^A-Za-z0-9._-]+', '_', snap.student.username or 'student')
        ts_tag = timezone.localtime(snap.captured_at).strftime('%Y%m%d_%H%M%S') if snap.captured_at else 'snapshot'
        filename = f"ciu_snapshot_{snap.id}_{safe_user}_{ts_tag}.{ext}"

        response = HttpResponse(img_bytes, content_type=content_type)
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        return response

    def _authenticate_export_staff(self, request):
        authenticate_token_param(request)
        user = getattr(request, 'user', None)
        allowed_roles = [
            'admin', 'platform_coordinator', 'lecturer', 'dean',
            'faculty_admin', 'faculty_secretary', 'registrar', 'dvc', 'vc'
        ]
        if not user or not user.is_authenticated or (user.role not in allowed_roles and not user.is_superuser):
            return None
        return user

    def _build_proctoring_logs_csv_text(self, snapshots_list, request):
        import csv
        import io
        from datetime import datetime, time as dt_time

        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow([
            'Record Type', 'Timestamp (EAT)', 'Student Name', 'Username', 'Reg Number',
            'Faculty Code', 'Faculty Name', 'Assessment Type', 'Assessment Title',
            'Course Code', 'Course Unit', 'Camera State', 'Camera Active', 'Mic Active',
            'Tab Switches', 'IP Address', 'Flag / Audit Details', 'Snapshot ID'
        ])

        student_ids = set()
        for snap in snapshots_list:
            student_ids.add(snap.student_id)
            fac = None
            if snap.exam and snap.exam.course and snap.exam.course.faculty:
                fac = snap.exam.course.faculty
            elif snap.test and snap.test.course and snap.test.course.faculty:
                fac = snap.test.course.faculty
            elif snap.student and snap.student.faculty:
                fac = snap.student.faculty

            atype = 'Exam' if snap.exam_id else ('Test' if snap.test_id else (snap.assessment_type or 'Assessment').title())
            atitle = snap.exam.title if snap.exam else (snap.test.title if snap.test else 'Assessment')
            ccode = snap.exam.course.code if (snap.exam and snap.exam.course) else (snap.test.course.code if (snap.test and snap.test.course) else '')
            cunit = (
                f"{snap.exam.course_unit.code} - {snap.exam.course_unit.name}"
                if (snap.exam and snap.exam.course_unit)
                else (f"{snap.test.course_unit.code} - {snap.test.course_unit.name}" if (snap.test and snap.test.course_unit) else '')
            )
            ts_eat = timezone.localtime(snap.captured_at).strftime('%Y-%m-%d %H:%M:%S EAT') if snap.captured_at else ''
            writer.writerow([
                'SNAPSHOT',
                ts_eat,
                snap.student.get_full_name() or snap.student.username,
                snap.student.username,
                getattr(snap.student, 'registration_number', '') or '',
                fac.code if fac else '',
                fac.name if fac else '',
                atype,
                atitle,
                ccode,
                cunit,
                snap.camera_state or ('camera_on' if snap.is_camera_active else 'camera_off'),
                'Yes' if snap.is_camera_active else 'No',
                'Yes' if getattr(snap, 'is_mic_active', True) else 'No',
                snap.tab_switches_count,
                snap.ip_address or '',
                snap.flag_reason or 'Normal Capture',
                snap.id,
            ])

        # Also append matching SystemLog proctoring/security/inactivity/network events for the same scope & date window
        proctor_actions = [
            'PROCTORING_CAMERA_OFF_VIOLATION',
            'PROCTORING_CAMERA_BLOCKED_VIOLATION',
            'PROCTORING_FACE_NOT_VISIBLE_VIOLATION',
            'PROCTORING_MIC_OFF_NOTICE',
            'PROCTORING_CAMERA_STATE_ON',
            'PROCTORING_FLAGGED',
            'TAB_SWITCH_SECURITY_ALERT',
            'PROCTOR_WARNING_ISSUED',
            'PROCTOR_ATTEMPT_TERMINATED',
            'EXAM_NETWORK_LOST',
            'EXAM_NETWORK_RESTORED',
            'EXAM_INACTIVITY_DETECTED',
            'EXAM_ACTIVITY_RESUMED',
            'TEST_NETWORK_LOST',
            'TEST_NETWORK_RESTORED',
            'TEST_INACTIVITY_DETECTED',
            'TEST_ACTIVITY_RESUMED',
        ]
        logs_qs = SystemLog.objects.select_related('user', 'user__faculty').filter(action__in=proctor_actions).order_by('-timestamp')
        user = request.user
        if user.role in ['dean', 'faculty_admin', 'faculty_secretary']:
            assigned_facs = get_user_assigned_faculties(user)
            logs_qs = logs_qs.filter(user__faculty__in=assigned_facs)
        elif user.role == 'lecturer':
            if student_ids:
                logs_qs = logs_qs.filter(user_id__in=student_ids)
            else:
                logs_qs = logs_qs.none()

        faculty_param = request.query_params.get('faculties') or request.query_params.get('faculty')
        if faculty_param and str(faculty_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            f_val = str(faculty_param).strip()
            if f_val.isdigit():
                logs_qs = logs_qs.filter(user__faculty_id=int(f_val))
            else:
                logs_qs = logs_qs.filter(user__faculty__code__iexact=f_val)

        exam_param = request.query_params.get('exam_id') or request.query_params.get('exam')
        if exam_param and str(exam_param).strip().upper() not in ['ALL', 'NONE', 'NULL', 'UNDEFINED', '']:
            if student_ids:
                logs_qs = logs_qs.filter(user_id__in=student_ids)
            elif str(exam_param).strip().isdigit():
                ex_obj = Exam.objects.filter(id=int(str(exam_param).strip())).first()
                if ex_obj:
                    logs_qs = logs_qs.filter(details__icontains=ex_obj.title)

        date_from = request.query_params.get('date_from') or request.query_params.get('start_date')
        if date_from and str(date_from).strip():
            try:
                d_from = datetime.strptime(str(date_from).strip()[:10], '%Y-%m-%d').date()
                dt_from = timezone.make_aware(datetime.combine(d_from, dt_time.min), timezone.get_current_timezone())
                logs_qs = logs_qs.filter(timestamp__gte=dt_from)
            except (ValueError, TypeError):
                pass

        date_to = request.query_params.get('date_to') or request.query_params.get('end_date')
        if date_to and str(date_to).strip():
            try:
                d_to = datetime.strptime(str(date_to).strip()[:10], '%Y-%m-%d').date()
                dt_to = timezone.make_aware(datetime.combine(d_to, dt_time.max), timezone.get_current_timezone())
                logs_qs = logs_qs.filter(timestamp__lte=dt_to)
            except (ValueError, TypeError):
                pass

        for log_entry in logs_qs[:1000]:
            u = log_entry.user
            ts_eat = timezone.localtime(log_entry.timestamp).strftime('%Y-%m-%d %H:%M:%S EAT') if log_entry.timestamp else ''
            writer.writerow([
                'SECURITY_LOG',
                ts_eat,
                (u.get_full_name() or u.username) if u else 'System',
                u.username if u else '',
                getattr(u, 'registration_number', '') if u else '',
                u.faculty.code if (u and u.faculty) else '',
                u.faculty.name if (u and u.faculty) else '',
                'Proctoring Audit',
                log_entry.action,
                '',
                '',
                log_entry.action,
                '',
                '',
                '',
                log_entry.ip_address or '',
                log_entry.details or '',
                '',
            ])

        return output.getvalue()

    @action(detail=False, methods=['get'], url_path='export_logs_csv', permission_classes=[permissions.AllowAny])
    def export_logs_csv(self, request):
        user = self._authenticate_export_staff(request)
        if not user:
            return Response({'detail': 'Authentication credentials were not provided or unauthorized.'}, status=status.HTTP_401_UNAUTHORIZED)

        qs = self.get_queryset()
        try:
            limit = min(int(request.query_params.get('limit', 2000)), 5000)
        except (ValueError, TypeError):
            limit = 2000
        snapshots_list = list(qs[:limit])
        csv_text = self._build_proctoring_logs_csv_text(snapshots_list, request)

        now_tag = timezone.localtime(timezone.now()).strftime('%Y%m%d_%H%M')
        filename = f"ciu_proctoring_logs_{now_tag}.csv"
        log_system_event(
            user,
            "PROCTORING_LOGS_EXPORTED",
            level="AUDIT",
            details=f"{user.username} ({user.role}) exported {len(snapshots_list)} proctoring log/snapshot rows (filters: exam={request.query_params.get('exam_id') or request.query_params.get('exam') or 'ALL'}, faculty={request.query_params.get('faculty') or 'ALL'}, from={request.query_params.get('date_from') or 'ANY'}, to={request.query_params.get('date_to') or 'ANY'})."
        )

        response = HttpResponse(csv_text, content_type='text/csv; charset=utf-8')
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        return response

    @action(detail=False, methods=['get'], url_path='export_screenshots_zip', permission_classes=[permissions.AllowAny])
    def export_screenshots_zip(self, request):
        import base64
        import io
        import json
        import re
        import zipfile

        user = self._authenticate_export_staff(request)
        if not user:
            return Response({'detail': 'Authentication credentials were not provided or unauthorized.'}, status=status.HTTP_401_UNAUTHORIZED)

        qs = self.get_queryset()
        try:
            limit = min(int(request.query_params.get('limit', 500)), 1000)
        except (ValueError, TypeError):
            limit = 500
        snapshots_list = list(qs[:limit])

        def _safe_name(val, fallback='unknown'):
            cleaned = re.sub(r'[^A-Za-z0-9._-]+', '_', str(val or '').strip()).strip('._-')
            return (cleaned[:60] or fallback)

        zip_buffer = io.BytesIO()
        saved_images = 0
        violation_count = 0

        with zipfile.ZipFile(zip_buffer, 'w', zipfile.ZIP_DEFLATED) as zf:
            csv_text = self._build_proctoring_logs_csv_text(snapshots_list, request)
            zf.writestr('proctoring_logs.csv', csv_text.encode('utf-8'))

            for snap in snapshots_list:
                c_state = snap.camera_state or ('camera_on' if snap.is_camera_active else 'camera_off')
                if not snap.is_camera_active or c_state in ['camera_off', 'camera_blocked', 'face_not_visible'] or snap.flag_reason:
                    violation_count += 1

                img_raw = (snap.image_data or '').strip()
                if not img_raw:
                    continue

                ext = 'jpg'
                b64_payload = img_raw
                if img_raw.startswith('data:'):
                    header, _, b64_payload = img_raw.partition(',')
                    if 'image/png' in header.lower():
                        ext = 'png'
                    elif 'image/webp' in header.lower():
                        ext = 'webp'

                try:
                    img_bytes = base64.b64decode(b64_payload)
                except Exception:
                    continue

                fac_code = 'GEN'
                if snap.exam and snap.exam.course and snap.exam.course.faculty:
                    fac_code = snap.exam.course.faculty.code
                elif snap.test and snap.test.course and snap.test.course.faculty:
                    fac_code = snap.test.course.faculty.code
                elif snap.student and snap.student.faculty:
                    fac_code = snap.student.faculty.code

                assess_folder = _safe_name(snap.exam.title if snap.exam else (snap.test.title if snap.test else 'Assessment'), 'Assessment')
                student_folder = _safe_name(
                    f"{getattr(snap.student, 'registration_number', '') or snap.student.username}_{snap.student.get_full_name() or snap.student.username}",
                    snap.student.username
                )
                ts_tag = timezone.localtime(snap.captured_at).strftime('%Y%m%d_%H%M%S') if snap.captured_at else 'unknown_time'
                fname = f"screenshots/{_safe_name(fac_code, 'GEN')}/{assess_folder}/{student_folder}/{ts_tag}_{_safe_name(c_state, 'state')}_snap{snap.id}.{ext}"
                zf.writestr(fname, img_bytes)
                saved_images += 1

            summary_meta = {
                'exported_at_eat': timezone.localtime(timezone.now()).strftime('%Y-%m-%d %H:%M:%S EAT'),
                'exported_by': user.username,
                'exported_by_role': user.role,
                'filters': {
                    'exam_id': request.query_params.get('exam_id') or request.query_params.get('exam') or 'ALL',
                    'test_id': request.query_params.get('test_id') or request.query_params.get('test') or 'ALL',
                    'faculty': request.query_params.get('faculty') or request.query_params.get('faculties') or 'ALL',
                    'date_from': request.query_params.get('date_from') or request.query_params.get('start_date') or 'ANY',
                    'date_to': request.query_params.get('date_to') or request.query_params.get('end_date') or 'ANY',
                },
                'total_records': len(snapshots_list),
                'screenshots_included': saved_images,
                'flagged_records': violation_count,
            }
            zf.writestr('summary.json', json.dumps(summary_meta, indent=2).encode('utf-8'))

        zip_buffer.seek(0)
        now_tag = timezone.localtime(timezone.now()).strftime('%Y%m%d_%H%M')
        filename = f"ciu_proctoring_screenshots_and_logs_{now_tag}.zip"

        log_system_event(
            user,
            "PROCTORING_SCREENSHOTS_EXPORTED",
            level="AUDIT",
            details=f"{user.username} ({user.role}) downloaded proctoring ZIP archive with {saved_images} screenshot(s) and {len(snapshots_list)} log record(s)."
        )

        response = HttpResponse(zip_buffer.getvalue(), content_type='application/zip')
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        return response


# 20. Question CRUD ViewSets for Scorecard Layout Editing
class TestQuestionViewSet(viewsets.ModelViewSet):
    queryset = TestQuestion.objects.all()
    serializer_class = TestQuestionLecturerSerializer
    permission_classes = [permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator | IsFacultyAdmin]

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return TestQuestion.objects.none()
        test_id = self.request.query_params.get('test') or self.request.query_params.get('test_id')
        qs = TestQuestion.objects.all().order_by('section', 'order_index', 'id')
        if test_id:
            qs = qs.filter(test_id=test_id)
        elif user.role == 'student':
            return TestQuestion.objects.none()
        elif user.role == 'lecturer':
            qs = qs.filter(test__lecturer=user)
        return qs.distinct()

    def perform_create(self, serializer):
        user = self.request.user
        test_obj = serializer.validated_data.get('test')
        if user.role == 'lecturer' and test_obj and test_obj.lecturer != user:
            raise serializers.ValidationError({"detail": "Permission Denied: You can only add questions to your own tests."})
        serializer.save()

    def perform_update(self, serializer):
        user = self.request.user
        if user.role == 'lecturer' and serializer.instance.test.lecturer != user:
            raise serializers.ValidationError({"detail": "Permission Denied: You can only edit questions on your own tests."})
        serializer.save()

    def perform_destroy(self, instance):
        user = self.request.user
        if user.role == 'lecturer' and instance.test.lecturer != user:
            raise serializers.ValidationError({"detail": "Permission Denied: You can only delete questions from your own tests."})
        instance.delete()


class QuestionViewSet(viewsets.ModelViewSet):
    queryset = Question.objects.all().order_by('section', 'order_index', 'id')
    serializer_class = QuestionLecturerSerializer
    permission_classes = [permissions.IsAuthenticated, IsLecturer | IsAdmin | IsPlatformCoordinator]

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return Question.objects.none()
        exam_id = self.request.query_params.get('exam') or self.request.query_params.get('exam_id')
        qs = Question.objects.all().order_by('section', 'order_index', 'id')
        if exam_id:
            qs = qs.filter(exam_id=exam_id)
        elif user.role == 'student':
            return Question.objects.none()
        elif user.role == 'lecturer':
            assigned_courses = user.assigned_courses.values_list('id', flat=True)
            qs = qs.filter(
                models.Q(exam__lecturer=user) |
                models.Q(exam__course_unit__lecturers=user) |
                models.Q(exam__course__id__in=assigned_courses)
            )
        return qs.distinct()

    def _check_question_permission(self, user, exam_obj, action_label="modify"):
        if user.role == 'lecturer' and exam_obj:
            is_owner = (exam_obj.lecturer == user) or (exam_obj.course_unit and exam_obj.course_unit.lecturers.filter(id=user.id).exists())
            if not is_owner:
                raise serializers.ValidationError({"detail": f"Permission Denied: You can only {action_label} questions on your own timetabled exams."})
            if exam_obj.is_approved_by_dean:
                raise serializers.ValidationError({"detail": "Permission Denied: Approved exams cannot be modified by the lecturer."})

    def perform_create(self, serializer):
        user = self.request.user
        exam_obj = serializer.validated_data.get('exam')
        self._check_question_permission(user, exam_obj, "add")
        serializer.save()

    def perform_update(self, serializer):
        user = self.request.user
        self._check_question_permission(user, serializer.instance.exam, "edit")
        serializer.save()

    def perform_destroy(self, instance):
        user = self.request.user
        self._check_question_permission(user, instance.exam, "delete")
        instance.delete()


# 21. Notifications ViewSet
class NotificationViewSet(viewsets.ModelViewSet):
    serializer_class = NotificationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return Notification.objects.none()
        return Notification.objects.filter(recipient=user).order_by('-created_at')

    def list(self, request, *args, **kwargs):
        user = request.user
        if user.is_authenticated and user.role == 'student':
            self._check_upcoming_assessments(user)
        return super().list(request, *args, **kwargs)

    def _check_upcoming_assessments(self, student):
        try:
            now = timezone.now()
            soon = now + timezone.timedelta(hours=24)
            student_courses = get_user_scoped_courses(student)
            
            upcoming_exams = Exam.objects.filter(
                models.Q(is_approved_by_dean=True) | models.Q(is_published=True),
                scheduled_start__gte=now - timezone.timedelta(hours=2),
                scheduled_start__lte=soon
            ).filter(
                models.Q(course__in=student_courses) |
                models.Q(course_unit__course__in=student_courses) |
                models.Q(additional_courses__in=student_courses)
            ).distinct()

            for exam in upcoming_exams:
                key = f"exam_upcoming_{exam.id}"
                if not Notification.objects.filter(recipient=student, metadata__event_key=key).exists():
                    time_str = exam.scheduled_start.strftime('%a, %d %b %Y at %I:%M %p') if exam.scheduled_start else 'Soon'
                    Notification.objects.create(
                        recipient=student,
                        title=f"⏰ Upcoming Final Exam: {exam.title}",
                        message=f"Your final examination '{exam.title}' ({getattr(exam.course, 'code', '')}) is scheduled for {time_str}. Ensure 100% tuition clearance and enable your camera.",
                        notification_type='upcoming_assessment',
                        action_url="/dashboard/exams/",
                        metadata={'event_key': key, 'exam_id': exam.id}
                    )

            upcoming_tests = Test.objects.filter(
                is_published=True,
                scheduled_start__gte=now - timezone.timedelta(hours=2),
                scheduled_start__lte=soon
            ).filter(
                models.Q(course__in=student_courses) |
                models.Q(course_unit__course__in=student_courses)
            ).distinct()

            for test in upcoming_tests:
                key = f"test_upcoming_{test.id}"
                if not Notification.objects.filter(recipient=student, metadata__event_key=key).exists():
                    time_str = test.scheduled_start.strftime('%a, %d %b %Y at %I:%M %p') if test.scheduled_start else 'Soon'
                    Notification.objects.create(
                        recipient=student,
                        title=f"⏰ Upcoming Course Test: {test.title}",
                        message=f"Course test '{test.title}' ({getattr(test.course, 'code', '')}) is scheduled for {time_str}. Prepare your device.",
                        notification_type='upcoming_assessment',
                        action_url="/dashboard/tests/",
                        metadata={'event_key': key, 'test_id': test.id}
                    )
        except Exception as e:
            logger.error(f"Error checking upcoming assessments for student {student.id}: {e}")

    @action(detail=False, methods=['get'])
    def unread_count(self, request):
        count = Notification.objects.filter(recipient=request.user, is_read=False).count()
        return Response({'unread_count': count})

    @action(detail=True, methods=['post'])
    def mark_read(self, request, pk=None):
        notif = self.get_object()
        notif.is_read = True
        notif.save(update_fields=['is_read'])
        return Response({'detail': 'Notification marked as read.', 'id': notif.id, 'is_read': True})

    @action(detail=False, methods=['post'])
    def mark_all_read(self, request):
        updated = Notification.objects.filter(recipient=request.user, is_read=False).update(is_read=True)
        return Response({'detail': f'Marked {updated} notifications as read.', 'updated': updated})



