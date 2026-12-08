from django.db import models
from django.utils import timezone
from rest_framework import serializers
from .models import (
    User, Faculty, Invitation, Course, CourseUnit, Application, Exam, Question, ExamAttempt, 
    Test, TestQuestion, TestAttempt, ClassContent, AttendanceSession, AttendanceRecord,
    ClassTimetable, ExamTimetable, SystemLog, ProctoringSetting, SystemNoticeSetting,
    TemporaryClearance, QuestionBank, QuestionBankItem, ProctorSnapshot,
    Notification, ProctorMessage, ClearanceGateSetting
)


def resolve_user_faculty(user):
    if not user:
        return None
    if hasattr(user, '_resolved_faculty'):
        return user._resolved_faculty

    fac = None
    if getattr(user, 'faculty_id', None):
        fac = user.faculty
    elif getattr(user, 'role', '') in ['faculty_admin', 'faculty_secretary']:
        if hasattr(user, 'assigned_faculties') and user.assigned_faculties.exists():
            fac = user.assigned_faculties.first()
        elif hasattr(user, 'administered_faculties') and user.administered_faculties.exists():
            fac = user.administered_faculties.first()
        else:
            fac = Faculty.objects.filter(secretary=user).first()
    elif getattr(user, 'role', '') == 'dean':
        if hasattr(user, 'assigned_faculties') and user.assigned_faculties.exists():
            fac = user.assigned_faculties.first()
        elif hasattr(user, 'managed_faculties') and user.managed_faculties.exists():
            fac = user.managed_faculties.first()
        else:
            fac = Faculty.objects.filter(dean=user).first()
    elif getattr(user, 'role', '') == 'student':
        # Check in-memory prefetched assigned_courses if available
        if hasattr(user, '_prefetched_objects_cache') and 'assigned_courses' in user._prefetched_objects_cache:
            for c in user.assigned_courses.all():
                if getattr(c, 'faculty', None):
                    fac = c.faculty
                    break
        if not fac:
            course = user.assigned_courses.select_related('faculty').filter(faculty__isnull=False).first()
            if course and course.faculty:
                fac = course.faculty
            else:
                app = user.course_applications.filter(status='approved').select_related('course__faculty').first()
                if app and app.course and app.course.faculty:
                    fac = app.course.faculty
    elif getattr(user, 'role', '') == 'lecturer':
        if hasattr(user, '_prefetched_objects_cache') and 'assigned_faculties' in user._prefetched_objects_cache:
            facs = list(user.assigned_faculties.all())
            if facs:
                fac = facs[0]
        elif hasattr(user, 'assigned_faculties') and user.assigned_faculties.exists():
            fac = user.assigned_faculties.first()

        if not fac:
            if hasattr(user, '_prefetched_objects_cache') and 'assigned_course_units' in user._prefetched_objects_cache:
                for u in user.assigned_course_units.all():
                    if getattr(u, 'course', None) and getattr(u.course, 'faculty', None):
                        fac = u.course.faculty
                        break
            else:
                unit = user.assigned_course_units.select_related('course__faculty').filter(course__faculty__isnull=False).first()
                if unit and unit.course and unit.course.faculty:
                    fac = unit.course.faculty
        if not fac:
            course = user.assigned_courses.select_related('faculty').filter(faculty__isnull=False).first()
            if course and course.faculty:
                fac = course.faculty

    if not fac and hasattr(user, 'get_assigned_faculties_qs'):
        fac = user.get_assigned_faculties_qs().first()

    user._resolved_faculty = fac
    return fac


class UserListSerializer(serializers.ListSerializer):
    def to_representation(self, data):
        iterable = data.all() if hasattr(data, 'all') else data
        items = list(iterable) if iterable is not None else []
        try:
            from .clearance import batch_preload_clearance
            batch_preload_clearance(items)
        except Exception:
            pass
        return super().to_representation(items)


class UserSerializer(serializers.ModelSerializer):
    faculty_name = serializers.SerializerMethodField()
    faculty_code = serializers.SerializerMethodField()
    registration_number = serializers.ReadOnlyField()
    assigned_course_codes = serializers.SerializerMethodField()
    assigned_faculty_details = serializers.SerializerMethodField()
    assigned_course_unit_details = serializers.SerializerMethodField()
    gender_display = serializers.CharField(source='get_gender_display', read_only=True)
    is_test_cleared = serializers.SerializerMethodField()
    is_exam_cleared = serializers.SerializerMethodField()
    clearance_source = serializers.SerializerMethodField()
    clearance_mode = serializers.SerializerMethodField()
    is_temp_cleared = serializers.SerializerMethodField()
    temp_clearance_info = serializers.SerializerMethodField()
    effective_tuition_percentage = serializers.SerializerMethodField()
    clearance_level = serializers.SerializerMethodField()
    is_test_50_gate_enabled = serializers.SerializerMethodField()
    is_exam_100_gate_enabled = serializers.SerializerMethodField()

    class Meta:
        model = User
        list_serializer_class = UserListSerializer
        fields = ('id', 'username', 'email', 'first_name', 'last_name', 'role', 'phone', 'gender', 'gender_display', 'tuition_paid_percentage', 'effective_tuition_percentage', 'faculty', 'faculty_name', 'faculty_code', 'assigned_faculties', 'assigned_faculty_details', 'assigned_courses', 'assigned_course_codes', 'assigned_course_unit_details', 'reg_number', 'registration_number', 'year_of_study', 'semester', 'academic_year', 'entry_year', 'intake', 'must_change_password', 'is_active', 'is_test_cleared', 'is_exam_cleared', 'is_temp_cleared', 'clearance_source', 'clearance_mode', 'temp_clearance_info', 'clearance_level', 'is_test_50_gate_enabled', 'is_exam_100_gate_enabled')
        read_only_fields = ('role', 'registration_number', 'is_active')

    def get_faculty_name(self, obj):
        fac = resolve_user_faculty(obj)
        return fac.name if fac else None

    def get_faculty_code(self, obj):
        fac = resolve_user_faculty(obj)
        return fac.code if fac else None

    def get_assigned_faculty_details(self, obj):
        if hasattr(obj, 'get_assigned_faculties_qs'):
            facs = list(obj.get_assigned_faculties_qs())
        else:
            facs = list(obj.assigned_faculties.all())
            if not facs and obj.faculty:
                facs = [obj.faculty]
        return [{'id': f.id, 'code': f.code, 'name': f.name} for f in facs]

    def get_assigned_course_unit_details(self, obj):
        if obj.role != 'lecturer':
            return []
        units = list(obj.assigned_course_units.select_related('course', 'course__faculty').all())
        return [{
            'id': u.id,
            'code': u.code,
            'name': u.name,
            'course_code': u.course.code if u.course else '',
            'course_name': u.course.name if u.course else '',
            'faculty_code': u.course.faculty.code if (u.course and u.course.faculty) else ''
        } for u in units]

    def validate_gender(self, value):
        if not value:
            return 'other'
        val = str(value).strip().lower()
        if val in ['m', 'male', 'man', 'boy']:
            return 'male'
        elif val in ['f', 'female', 'woman', 'girl']:
            return 'female'
        return 'other'

    def get_assigned_course_codes(self, obj):
        codes = set(c.code for c in obj.assigned_courses.all())
        if obj.role == 'lecturer':
            for unit in obj.assigned_course_units.select_related('course').all():
                if unit.course:
                    codes.add(unit.course.code)
        return sorted(list(codes))

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if not data.get('faculty'):
            fac = resolve_user_faculty(instance)
            if fac:
                data['faculty'] = fac.id
        if instance.role == 'lecturer':
            unit_course_ids = list(instance.assigned_course_units.filter(course__isnull=False).values_list('course_id', flat=True).distinct())
            existing = set(data.get('assigned_courses') or [])
            data['assigned_courses'] = sorted(list(existing.union(unit_course_ids)))
            data['assigned_course_units'] = list(instance.assigned_course_units.values_list('id', flat=True))
        return data

    def _get_clearance(self, obj):
        if not hasattr(obj, '_cached_clearance'):
            if obj.role != 'student':
                obj._cached_clearance = {
                    'is_exam_cleared': True,
                    'is_test_cleared': True,
                    'tuition_paid_percentage': 100.0,
                    'clearance_mode': 'staff',
                    'is_temp_cleared': False,
                    'temp_info': None,
                    'source': 'Staff / Faculty Role'
                }
            else:
                from .clearance import check_student_clearance
                acad = getattr(obj, 'academic_year', '2026/2027') or '2026/2027'
                sem = str(getattr(obj, 'semester', 1) or 1)
                obj._cached_clearance = check_student_clearance(obj, acad=acad, sem=sem)
        return obj._cached_clearance

    def get_is_test_cleared(self, obj):
        return self._get_clearance(obj).get('is_test_cleared', True)

    def get_is_exam_cleared(self, obj):
        return self._get_clearance(obj).get('is_exam_cleared', True)

    def get_clearance_source(self, obj):
        return self._get_clearance(obj).get('source', 'Staff')

    def get_clearance_mode(self, obj):
        return self._get_clearance(obj).get('clearance_mode', 'staff' if obj.role != 'student' else 'uncleared')

    def get_is_temp_cleared(self, obj):
        return self._get_clearance(obj).get('is_temp_cleared', False)

    def get_temp_clearance_info(self, obj):
        return self._get_clearance(obj).get('temp_info', None)

    def get_effective_tuition_percentage(self, obj):
        return self._get_clearance(obj).get('tuition_paid_percentage', float(obj.tuition_paid_percentage or 0.0))

    def get_is_test_50_gate_enabled(self, obj):
        return self._get_clearance(obj).get('is_test_50_gate_enabled', True)

    def get_is_exam_100_gate_enabled(self, obj):
        return self._get_clearance(obj).get('is_exam_100_gate_enabled', True)

    def get_clearance_level(self, obj):
        if obj.role != 'student':
            return 100
        clr = self._get_clearance(obj)
        pct = clr.get('tuition_paid_percentage', float(obj.tuition_paid_percentage or 0.0))
        if clr.get('is_exam_cleared') or pct >= 100.0:
            return 100
        elif clr.get('is_test_cleared') or pct >= 50.0:
            return 50
        return 0

class AdminUserSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False, allow_blank=True, allow_null=True)
    faculty_name = serializers.SerializerMethodField()
    faculty_code = serializers.SerializerMethodField()
    gender_display = serializers.CharField(source='get_gender_display', read_only=True)
    registration_number = serializers.ReadOnlyField()
    assigned_course_codes = serializers.SerializerMethodField()
    assigned_faculty_details = serializers.SerializerMethodField()
    assigned_course_unit_details = serializers.SerializerMethodField()
    gender_display = serializers.CharField(source='get_gender_display', read_only=True)
    is_test_cleared = serializers.SerializerMethodField()
    is_exam_cleared = serializers.SerializerMethodField()
    clearance_source = serializers.SerializerMethodField()
    clearance_mode = serializers.SerializerMethodField()
    is_temp_cleared = serializers.SerializerMethodField()
    temp_clearance_info = serializers.SerializerMethodField()
    effective_tuition_percentage = serializers.SerializerMethodField()
    clearance_level = serializers.SerializerMethodField()
    is_test_50_gate_enabled = serializers.SerializerMethodField()
    is_exam_100_gate_enabled = serializers.SerializerMethodField()

    class Meta:
        model = User
        list_serializer_class = UserListSerializer
        fields = ('id', 'username', 'email', 'password', 'first_name', 'last_name', 'role', 'phone', 'gender', 'gender_display', 'tuition_paid_percentage', 'effective_tuition_percentage', 'faculty', 'faculty_name', 'faculty_code', 'assigned_faculties', 'assigned_faculty_details', 'assigned_courses', 'assigned_course_codes', 'assigned_course_unit_details', 'reg_number', 'registration_number', 'year_of_study', 'semester', 'academic_year', 'entry_year', 'intake', 'must_change_password', 'is_active', 'is_test_cleared', 'is_exam_cleared', 'is_temp_cleared', 'clearance_source', 'clearance_mode', 'temp_clearance_info', 'clearance_level', 'is_test_50_gate_enabled', 'is_exam_100_gate_enabled')

    def get_faculty_name(self, obj):
        fac = resolve_user_faculty(obj)
        return fac.name if fac else None

    def get_faculty_code(self, obj):
        fac = resolve_user_faculty(obj)
        return fac.code if fac else None

    def get_assigned_faculty_details(self, obj):
        if hasattr(obj, 'get_assigned_faculties_qs'):
            facs = list(obj.get_assigned_faculties_qs())
        else:
            facs = list(obj.assigned_faculties.all())
            if not facs and obj.faculty:
                facs = [obj.faculty]
        return [{'id': f.id, 'code': f.code, 'name': f.name} for f in facs]

    def get_assigned_course_unit_details(self, obj):
        if obj.role != 'lecturer':
            return []
        units = list(obj.assigned_course_units.all())
        return [{
            'id': u.id,
            'code': u.code,
            'name': u.name,
            'course_code': u.course.code if u.course else '',
            'course_name': u.course.name if u.course else '',
            'faculty_code': u.course.faculty.code if (u.course and u.course.faculty) else ''
        } for u in units]

    def validate_phone(self, value):
        if value:
            return str(value).strip()[:20]
        return value

    def validate_gender(self, value):
        if not value:
            return 'other'
        val = str(value).strip().lower()
        if val in ['m', 'male', 'man', 'boy']:
            return 'male'
        elif val in ['f', 'female', 'woman', 'girl']:
            return 'female'
        return 'other'

    def create(self, validated_data):
        password = validated_data.pop('password', None)
        assigned_courses = validated_data.pop('assigned_courses', None)
        assigned_faculties = validated_data.pop('assigned_faculties', None)
        assigned_unit_ids = self.initial_data.get('assigned_course_units') or self.initial_data.get('course_units')

        user = super().create(validated_data)
        if assigned_courses is not None:
            user.assigned_courses.set(assigned_courses)
        if assigned_faculties is not None:
            user.assigned_faculties.set(assigned_faculties)
        if assigned_unit_ids is not None:
            from .models import CourseUnit
            units = CourseUnit.objects.filter(id__in=assigned_unit_ids)
            user.assigned_course_units.set(units)
        if password and str(password).strip():
            user.set_password(str(password).strip())
            user.must_change_password = True
            user.save()
        return user

    def update(self, instance, validated_data):
        password = validated_data.pop('password', None)
        assigned_courses = validated_data.pop('assigned_courses', None)
        assigned_faculties = validated_data.pop('assigned_faculties', None)
        assigned_unit_ids = self.initial_data.get('assigned_course_units') or self.initial_data.get('course_units')

        user = super().update(instance, validated_data)
        if assigned_courses is not None:
            user.assigned_courses.set(assigned_courses)
        if assigned_faculties is not None:
            user.assigned_faculties.set(assigned_faculties)
        if assigned_unit_ids is not None:
            from .models import CourseUnit
            units = CourseUnit.objects.filter(id__in=assigned_unit_ids)
            user.assigned_course_units.set(units)
        if password and str(password).strip():
            user.set_password(str(password).strip())
            user.save()

        # If user is a Faculty Secretary, sync their faculty assignment to Faculty.secretary
        if user.role in ['faculty_admin', 'faculty_secretary']:
            if user.faculty:
                Faculty.objects.filter(secretary=user).exclude(id=user.faculty.id).update(secretary=None)
                user.faculty.secretary = user
                user.faculty.save(update_fields=['secretary'])
                if not user.assigned_faculties.filter(id=user.faculty.id).exists():
                    user.assigned_faculties.add(user.faculty)
            elif not user.assigned_faculties.exists():
                Faculty.objects.filter(secretary=user).update(secretary=None)

        return user

    def get_assigned_course_codes(self, obj):
        codes = set(c.code for c in obj.assigned_courses.all())
        if obj.role == 'lecturer':
            for unit in obj.assigned_course_units.all():
                if unit.course and unit.course.code:
                    codes.add(unit.course.code)
        return sorted(list(codes))

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if not data.get('faculty'):
            fac = resolve_user_faculty(instance)
            if fac:
                data['faculty'] = fac.id
        if instance.role == 'lecturer':
            units = list(instance.assigned_course_units.all())
            unit_course_ids = sorted(list(set(u.course_id for u in units if u.course_id)))
            existing = set(data.get('assigned_courses') or [])
            data['assigned_courses'] = sorted(list(existing.union(unit_course_ids)))
            data['assigned_course_units'] = [u.id for u in units]
        return data

    def _get_clearance(self, obj):
        if not hasattr(obj, '_cached_clearance'):
            if obj.role != 'student':
                obj._cached_clearance = {
                    'is_exam_cleared': True,
                    'is_test_cleared': True,
                    'tuition_paid_percentage': 100.0,
                    'clearance_mode': 'staff',
                    'is_temp_cleared': False,
                    'temp_info': None,
                    'source': 'Staff / Faculty Role'
                }
            else:
                from .clearance import check_student_clearance
                acad = getattr(obj, 'academic_year', '2026/2027') or '2026/2027'
                sem = str(getattr(obj, 'semester', 1) or 1)
                obj._cached_clearance = check_student_clearance(obj, acad=acad, sem=sem)
        return obj._cached_clearance

    def get_is_test_cleared(self, obj):
        return self._get_clearance(obj).get('is_test_cleared', True)

    def get_is_exam_cleared(self, obj):
        return self._get_clearance(obj).get('is_exam_cleared', True)

    def get_clearance_source(self, obj):
        return self._get_clearance(obj).get('source', 'Staff')

    def get_clearance_mode(self, obj):
        return self._get_clearance(obj).get('clearance_mode', 'staff' if obj.role != 'student' else 'uncleared')

    def get_is_temp_cleared(self, obj):
        return self._get_clearance(obj).get('is_temp_cleared', False)

    def get_temp_clearance_info(self, obj):
        return self._get_clearance(obj).get('temp_info', None)

    def get_effective_tuition_percentage(self, obj):
        return self._get_clearance(obj).get('tuition_paid_percentage', float(obj.tuition_paid_percentage or 0.0))

    def get_is_test_50_gate_enabled(self, obj):
        return self._get_clearance(obj).get('is_test_50_gate_enabled', True)

    def get_is_exam_100_gate_enabled(self, obj):
        return self._get_clearance(obj).get('is_exam_100_gate_enabled', True)

    def get_clearance_level(self, obj):
        if obj.role != 'student':
            return 100
        clr = self._get_clearance(obj)
        pct = clr.get('tuition_paid_percentage', float(obj.tuition_paid_percentage or 0.0))
        if clr.get('is_exam_cleared') or pct >= 100.0:
            return 100
        elif clr.get('is_test_cleared') or pct >= 50.0:
            return 50
        return 0


class UserCreateSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True)
    invitation_code = serializers.UUIDField(required=False, write_only=True)

    class Meta:
        model = User
        fields = ('username', 'email', 'password', 'first_name', 'last_name', 'role', 'phone', 'gender', 'faculty', 'assigned_courses', 'invitation_code', 'reg_number', 'year_of_study', 'semester', 'intake')

    def validate_gender(self, value):
        if not value:
            return 'other'
        val = str(value).strip().lower()
        if val in ['m', 'male', 'man', 'boy']:
            return 'male'
        elif val in ['f', 'female', 'woman', 'girl']:
            return 'female'
        return 'other'

    def validate(self, attrs):
        invitation_code = attrs.get('invitation_code')
        role = attrs.get('role', 'student')
        
        if invitation_code:
            try:
                invite = Invitation.objects.get(id=invitation_code, is_used=False)
                attrs['role'] = invite.role
                attrs['email'] = invite.email
            except Invitation.DoesNotExist:
                raise serializers.ValidationError({"invitation_code": "Invalid or already used invitation code."})
        else:
            request = self.context.get('request')
            is_admin = request and request.user and request.user.is_authenticated and request.user.role in ['admin', 'platform_coordinator']
            if not is_admin and role != 'student':
                raise serializers.ValidationError({"role": "Only administrators can register users with non-student roles directly."})
                
        return attrs

    def create(self, validated_data):
        invitation_code = validated_data.pop('invitation_code', None)
        password = validated_data.pop('password')
        
        user = User.objects.create(**validated_data)
        user.set_password(password)
        user.must_change_password = True
        if user.role == 'student' and not user.reg_number:
            user.reg_number = user.registration_number
        user.save()

        if invitation_code:
            try:
                invite = Invitation.objects.get(id=invitation_code)
                invite.is_used = True
                invite.save()
            except Invitation.DoesNotExist:
                pass

        return user

class FacultySerializer(serializers.ModelSerializer):
    dean_name = serializers.CharField(source='dean.get_full_name', read_only=True)
    secretary_name = serializers.CharField(source='secretary.get_full_name', read_only=True)

    class Meta:
        model = Faculty
        fields = '__all__'

class CourseSerializer(serializers.ModelSerializer):
    faculty_name = serializers.CharField(source='faculty.name', read_only=True, allow_null=True)
    faculty_code = serializers.CharField(source='faculty.code', read_only=True, allow_null=True)
    units_count = serializers.IntegerField(source='units.count', read_only=True)

    class Meta:
        model = Course
        fields = '__all__'

class CourseUnitSerializer(serializers.ModelSerializer):
    course_code = serializers.CharField(source='course.code', read_only=True)
    course_name = serializers.CharField(source='course.name', read_only=True)
    faculty_id = serializers.IntegerField(source='course.faculty.id', read_only=True, allow_null=True)
    faculty_code = serializers.CharField(source='course.faculty.code', read_only=True, allow_null=True)
    faculty_name = serializers.CharField(source='course.faculty.name', read_only=True, allow_null=True)
    semester_display = serializers.CharField(source='get_semester_display', read_only=True)
    year_of_study_display = serializers.CharField(source='get_year_of_study_display', read_only=True)
    lecturer_details = UserSerializer(source='lecturers', many=True, read_only=True)

    class Meta:
        model = CourseUnit
        fields = '__all__'

class InvitationSerializer(serializers.ModelSerializer):
    created_by_username = serializers.CharField(source='created_by.username', read_only=True)

    class Meta:
        model = Invitation
        fields = ('id', 'email', 'role', 'created_by', 'created_by_username', 'is_used', 'created_at')
        read_only_fields = ('id', 'created_by', 'is_used', 'created_at')

class ApplicationSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(source='student.username', read_only=True)
    course_name = serializers.CharField(source='course.name', read_only=True)
    course_code = serializers.CharField(source='course.code', read_only=True)
    reviewed_by_name = serializers.CharField(source='reviewed_by.username', read_only=True)

    class Meta:
        model = Application
        fields = '__all__'
        read_only_fields = ('student', 'reviewed_by', 'status')

class ApplicationReviewSerializer(serializers.ModelSerializer):
    class Meta:
        model = Application
        fields = ('status', 'reviewer_feedback')

    def update(self, instance, validated_data):
        instance.status = validated_data.get('status', instance.status)
        instance.reviewer_feedback = validated_data.get('reviewer_feedback', instance.reviewer_feedback)
        instance.reviewed_by = self.context['request'].user
        instance.save()
        return instance

class QuestionLecturerSerializer(serializers.ModelSerializer):
    class Meta:
        model = Question
        fields = '__all__'

class QuestionStudentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Question
        fields = (
            'id', 'exam', 'section', 'question_number', 'question_text',
            'option_a', 'option_b', 'option_c', 'option_d',
            'question_type', 'points', 'guidelines',
            'sub_parts', 'table_data', 'image_data', 'image_caption',
            'formula_data', 'allow_student_table', 'allow_student_calculation',
            'allow_student_graph',
            'order_index'
        )

class ExamSerializer(serializers.ModelSerializer):
    course_name = serializers.CharField(source='course.name', read_only=True)
    course_code = serializers.CharField(source='course.code', read_only=True)
    faculty_id = serializers.SerializerMethodField()
    faculty_name = serializers.SerializerMethodField()
    faculty_code = serializers.SerializerMethodField()
    course_unit_name = serializers.CharField(source='course_unit.name', read_only=True, allow_null=True)
    course_unit_code = serializers.CharField(source='course_unit.code', read_only=True, allow_null=True)
    course_unit_course = serializers.IntegerField(source='course_unit.course_id', read_only=True, allow_null=True)
    course_unit_course_code = serializers.CharField(source='course_unit.course.code', read_only=True, allow_null=True)
    course_unit_year = serializers.IntegerField(source='course_unit.year_of_study', read_only=True, allow_null=True)
    course_unit_semester = serializers.IntegerField(source='course_unit.semester', read_only=True, allow_null=True)
    lecturer_name = serializers.CharField(source='lecturer.get_full_name', read_only=True)
    approved_by_name = serializers.SerializerMethodField()
    reviewed_by_name = serializers.SerializerMethodField()
    timetable_id = serializers.SerializerMethodField()
    has_timetable = serializers.SerializerMethodField()
    is_without_timetabling = serializers.SerializerMethodField()
    is_without_approval = serializers.SerializerMethodField()
    questions_count = serializers.SerializerMethodField()
    additional_courses = serializers.PrimaryKeyRelatedField(many=True, queryset=Course.objects.all(), required=False)
    additional_course_units = serializers.PrimaryKeyRelatedField(many=True, queryset=CourseUnit.objects.all(), required=False)
    additional_course_details = serializers.SerializerMethodField()
    additional_course_unit_details = serializers.SerializerMethodField()
    special_students_details = serializers.SerializerMethodField()
    status = serializers.SerializerMethodField()
    pass_percentage = serializers.FloatField(source='pass_mark', read_only=True)
    paper_total_points = serializers.SerializerMethodField()
    effective_max_score = serializers.SerializerMethodField()

    def to_internal_value(self, data):
        mutable_data = data.copy() if hasattr(data, 'copy') else dict(data)
        if 'pass_mark' in mutable_data and 'pass_percentage' not in mutable_data:
            mutable_data['pass_percentage'] = mutable_data['pass_mark']
        elif 'pass_percentage' in mutable_data and 'pass_mark' not in mutable_data:
            mutable_data['pass_mark'] = mutable_data['pass_percentage']
        if 'max_score' in mutable_data and mutable_data.get('max_score') in ('', 'null', 'None'):
            mutable_data['max_score'] = None
        if 'exam_weight_percentage' in mutable_data and mutable_data.get('exam_weight_percentage') not in (None, ''):
            try:
                ew = float(mutable_data['exam_weight_percentage'])
                mutable_data['coursework_weight_percentage'] = round(max(0.0, min(100.0, 100.0 - ew)), 2)
            except (ValueError, TypeError):
                pass
        elif 'coursework_weight_percentage' in mutable_data and mutable_data.get('coursework_weight_percentage') not in (None, ''):
            try:
                cw = float(mutable_data['coursework_weight_percentage'])
                mutable_data['exam_weight_percentage'] = round(max(0.0, min(100.0, 100.0 - cw)), 2)
            except (ValueError, TypeError):
                pass
        target_course_ids = mutable_data.get('target_course_ids')
        primary_course = mutable_data.get('course')
        if target_course_ids and isinstance(target_course_ids, list):
            existing_add = list(mutable_data.get('additional_courses') or [])
            combined = set(str(x) for x in existing_add)
            for cid in target_course_ids:
                if str(cid) != str(primary_course):
                    combined.add(str(cid))
            mutable_data['additional_courses'] = [int(x) for x in combined if str(x).isdigit()]

        target_unit_ids = mutable_data.get('target_course_unit_ids')
        primary_unit = mutable_data.get('course_unit')
        if target_unit_ids and isinstance(target_unit_ids, list):
            existing_units = list(mutable_data.get('additional_course_units') or [])
            combined_units = set(str(x) for x in existing_units)
            for uid in target_unit_ids:
                if str(uid) != str(primary_unit):
                    combined_units.add(str(uid))
            mutable_data['additional_course_units'] = [int(x) for x in combined_units if str(x).isdigit()]

        return super().to_internal_value(mutable_data)

    class Meta:
        model = Exam
        fields = '__all__'
        read_only_fields = ('lecturer', 'is_approved_by_dean', 'approved_by', 'approved_at', 'is_results_released', 'reviewed_by', 'reviewed_at', 'review_status')
        extra_kwargs = {
            'course': {'required': False}
        }

    def validate(self, attrs):
        start = attrs.get('scheduled_start')
        due = attrs.get('due_date')
        if start or due:
            eff_start = start or (self.instance.scheduled_start if self.instance else None)
            eff_due = due or (self.instance.due_date if self.instance else None)
            if eff_start and eff_due and eff_due > eff_start:
                attrs['duration_minutes'] = max(1, int(round((eff_due - eff_start).total_seconds() / 60)))
        elif not self.instance:
            eff_start = attrs.get('scheduled_start')
            eff_due = attrs.get('due_date')
            if eff_start and eff_due and eff_due > eff_start:
                attrs['duration_minutes'] = max(1, int(round((eff_due - eff_start).total_seconds() / 60)))
        if 'pass_mark' in attrs:
            val = attrs['pass_mark']
            if val is None:
                attrs['pass_mark'] = 50.0
            elif val < 0.0 or val > 100.0:
                raise serializers.ValidationError({"pass_mark": "Pass mark must be a percentage score between 0 and 100."})
        if 'max_score' in attrs and attrs['max_score'] is not None:
            if float(attrs['max_score']) <= 0.0:
                raise serializers.ValidationError({"max_score": "Maximum exam score must be greater than 0."})
        if 'exam_weight_percentage' in attrs and attrs['exam_weight_percentage'] is not None:
            ew = float(attrs['exam_weight_percentage'])
            if ew < 0.0 or ew > 100.0:
                raise serializers.ValidationError({"exam_weight_percentage": "Exam weight contribution must be between 0 and 100%."})
            attrs['coursework_weight_percentage'] = round(100.0 - ew, 2)
        return attrs

    def get_paper_total_points(self, obj):
        total = sum(float(q.points or 0.0) for q in obj.questions.all())
        return round(total, 2)

    def get_effective_max_score(self, obj):
        if obj.max_score is not None and float(obj.max_score) > 0:
            return round(float(obj.max_score), 2)
        return self.get_paper_total_points(obj)

    def get_approved_by_name(self, obj):
        if obj.approved_by:
            return obj.approved_by.get_full_name() or obj.approved_by.username
        return None

    def get_reviewed_by_name(self, obj):
        if obj.reviewed_by:
            return obj.reviewed_by.get_full_name() or obj.reviewed_by.username
        return None

    def get_timetable_id(self, obj):
        tt = obj.timetables.first()
        if tt:
            return tt.id
        if obj.course_unit_id:
            tt_match = ExamTimetable.objects.filter(course_unit_id=obj.course_unit_id).order_by('-exam_date').first()
            if tt_match:
                return tt_match.id
        return None

    def get_has_timetable(self, obj):
        return bool(self.get_timetable_id(obj))

    def get_is_without_timetabling(self, obj):
        return not bool(self.get_timetable_id(obj))

    def get_is_without_approval(self, obj):
        return not bool(obj.is_approved_by_dean)

    def get_special_students_details(self, obj):
        return [
            {
                'id': s.id,
                'username': s.username,
                'name': s.get_full_name() or s.username,
                'reg_number': s.reg_number or s.registration_number or 'N/A',
                'email': s.email
            }
            for s in obj.special_students.all()
        ]

    def get_status(self, obj):
        now = timezone.now()
        if obj.due_date and now > obj.due_date:
            return 'Ended'
        if obj.scheduled_start and now < obj.scheduled_start:
            return 'Scheduled'
        return 'In Progress'

    def get_faculty_id(self, obj):
        if obj.course and obj.course.faculty_id:
            return obj.course.faculty_id
        if obj.course_unit and obj.course_unit.course and obj.course_unit.course.faculty_id:
            return obj.course_unit.course.faculty_id
        return None

    def get_faculty_name(self, obj):
        if obj.course and obj.course.faculty:
            return obj.course.faculty.name
        if obj.course_unit and obj.course_unit.course and obj.course_unit.course.faculty:
            return obj.course_unit.course.faculty.name
        return None

    def get_faculty_code(self, obj):
        if obj.course and obj.course.faculty:
            return obj.course.faculty.code
        if obj.course_unit and obj.course_unit.course and obj.course_unit.course.faculty:
            return obj.course_unit.course.faculty.code
        return None

    def get_questions_count(self, obj):
        count = getattr(obj, '_annotated_questions_count', None)
        if count is not None:
            return count
        return obj.questions.count()

    def get_additional_course_details(self, obj):
        return [{'id': c.id, 'name': c.name, 'code': c.code} for c in obj.additional_courses.all()]

    def get_additional_course_unit_details(self, obj):
        return [{'id': u.id, 'name': u.name, 'code': u.code, 'course_id': u.course_id, 'course_code': u.course.code if u.course else ''} for u in obj.additional_course_units.all()]

def _build_attempt_proctoring_summary(obj, assessment_type='exam'):
    """
    Aggregates exact camera states (on/off), lens obstruction, no-face-detection incidents,
    and snapshot telemetry for attachment to exam/test scorecards and lecturer grading panels.
    Uses exact recorded events and database counts with zero hardcoded fallback numbers.
    """
    from .models import ProctorSnapshot
    from django.utils import timezone

    events = list(obj.camera_events or [])
    snap_qs = ProctorSnapshot.objects.filter(student=obj.student)
    if assessment_type == 'exam' and getattr(obj, 'exam_id', None):
        snap_qs = snap_qs.filter(models.Q(attempt_id=obj.id, assessment_type='exam') | models.Q(exam_id=obj.exam_id))
    elif assessment_type == 'test' and getattr(obj, 'test_id', None):
        snap_qs = snap_qs.filter(models.Q(attempt_id=obj.id, assessment_type='test') | models.Q(test_id=obj.test_id))
    else:
        snap_qs = snap_qs.filter(attempt_id=obj.id)

    if obj.started_at:
        snap_qs = snap_qs.filter(captured_at__gte=obj.started_at - timezone.timedelta(minutes=2))
    if obj.completed_at:
        snap_qs = snap_qs.filter(captured_at__lte=obj.completed_at + timezone.timedelta(minutes=5))

    snapshots_count = snap_qs.count()
    flagged_qs = snap_qs.filter(
        models.Q(is_camera_active=False) |
        models.Q(camera_state__in=['camera_off', 'camera_blocked', 'face_not_visible']) |
        (models.Q(flag_reason__isnull=False) & ~models.Q(flag_reason=''))
    )
    flagged_snapshots_count = flagged_qs.count()

    # If attempt has no explicit camera_events yet (e.g. legacy snapshot-only attempts),
    # reconstruct exact chronological state transitions from snapshots without any artificial cap.
    if not events and snapshots_count > 0:
        prev_snap_state = None
        for s in snap_qs.order_by('captured_at').only('captured_at', 'camera_state', 'is_camera_active', 'flag_reason'):
            st = (s.camera_state or ('camera_on' if s.is_camera_active else 'camera_off')).strip().lower()
            if st != prev_snap_state:
                is_v = st in {'camera_off', 'camera_blocked', 'face_not_visible', 'mic_off'} or not s.is_camera_active
                events.append({
                    'timestamp': timezone.localtime(s.captured_at).strftime('%Y-%m-%d %H:%M:%S EAT') if s.captured_at else '',
                    'state': st,
                    'severity': 'WARNING' if is_v else 'INFO',
                    'details': s.flag_reason or (f'Camera state recorded: {st.replace("_", " ")}')
                })
                prev_snap_state = st

    camera_on_incidents = sum(1 for e in events if (e.get('state') or '').lower() == 'camera_on')
    camera_off_incidents = sum(1 for e in events if (e.get('state') or '').lower() in ['camera_off', 'mic_off'])
    camera_blocked_incidents = sum(1 for e in events if (e.get('state') or '').lower() == 'camera_blocked')
    face_not_visible_incidents = sum(1 for e in events if (e.get('state') or '').lower() == 'face_not_visible')

    current_state = (getattr(obj, 'camera_state', None) or 'unknown').strip().lower()
    if current_state == 'unknown' and snapshots_count > 0:
        latest_snap = snap_qs.order_by('-captured_at').first()
        if latest_snap:
            current_state = (latest_snap.camera_state or ('camera_on' if latest_snap.is_camera_active else 'camera_off')).strip().lower()

    camera_was_off = camera_off_incidents > 0 or current_state == 'camera_off'
    camera_was_blocked = camera_blocked_incidents > 0 or current_state == 'camera_blocked'
    face_not_visible_detected = face_not_visible_incidents > 0 or current_state == 'face_not_visible'
    computed_total_violations = camera_off_incidents + camera_blocked_incidents + face_not_visible_incidents
    total_violations = computed_total_violations if events else int(getattr(obj, 'camera_violation_count', 0) or 0)
    has_violation = bool(total_violations > 0 or camera_was_off or camera_was_blocked or face_not_visible_detected)

    state_labels = {
        'camera_on': 'Camera On (Verified)',
        'camera_off': 'Camera Off (Proctoring Violation)',
        'camera_blocked': 'Camera Blocked / Obstructed (Violation)',
        'face_not_visible': 'No Face Detected / Turned Away (Violation)',
        'mic_off': 'Microphone Off (Flagged)',
        'unknown': 'No Camera Telemetry Recorded',
    }

    advisory_parts = []
    if camera_off_incidents > 0:
        advisory_parts.append(f"Camera OFF / denied ({camera_off_incidents} incident(s))")
    elif current_state == 'camera_off':
        advisory_parts.append("Camera OFF / denied")
    if camera_blocked_incidents > 0:
        advisory_parts.append(f"Camera blocked/covered ({camera_blocked_incidents} incident(s))")
    elif current_state == 'camera_blocked':
        advisory_parts.append("Camera blocked/covered")
    if face_not_visible_incidents > 0:
        advisory_parts.append(f"No face detected / turned away ({face_not_visible_incidents} incident(s))")
    elif current_state == 'face_not_visible':
        advisory_parts.append("No face detected / turned away")

    if advisory_parts:
        grading_advisory = (
            "PROCTORING VIOLATION LOGGED FOR GRADING REVIEW: "
            + "; ".join(advisory_parts)
            + ". Lecturers and administrators should consider applicable academic penalty or disqualification per university exam regulations."
        )
    elif camera_on_incidents > 0 or current_state == 'camera_on' or snapshots_count > 0:
        grading_advisory = f"Camera remained active ({camera_on_incidents} verified camera-on session(s)) and candidate visibility was maintained with 0 violations."
    else:
        grading_advisory = "No webcam violations recorded for this attempt."

    return {
        'camera_state': current_state,
        'camera_state_label': state_labels.get(current_state, current_state.replace('_', ' ').title()),
        'camera_was_off': camera_was_off,
        'camera_was_blocked': camera_was_blocked,
        'face_not_visible_detected': face_not_visible_detected,
        'camera_on_incidents': camera_on_incidents,
        'camera_off_incidents': camera_off_incidents,
        'camera_blocked_incidents': camera_blocked_incidents,
        'face_not_visible_incidents': face_not_visible_incidents,
        'total_camera_violations': total_violations,
        'snapshots_count': snapshots_count,
        'flagged_snapshots_count': flagged_snapshots_count,
        'camera_events': events,
        'has_proctoring_violation': has_violation,
        'grading_advisory': grading_advisory,
    }


def _compute_attempt_points_breakdown(obj, assessment_type='exam'):
    """
    Computes exact earned/total points across MCQ/objective and written/structured questions
    for both ExamAttempt and TestAttempt, seamlessly supporting existing and newly graded records.
    """
    parent = getattr(obj, 'exam', None) if assessment_type == 'exam' else getattr(obj, 'test', None)
    if not parent:
        return {
            'earned_points': 0.0,
            'total_points': 0.0,
            'configured_max_score': None,
            'effective_max_score': 0.0,
            'mcq_earned_points': 0.0,
            'mcq_total_points': 0.0,
            'structured_earned_points': 0.0,
            'structured_total_points': 0.0,
            'question_count': 0,
            'counted_question_ids': [],
            'excluded_question_ids': [],
            'exam_weight_percentage': 100.0,
            'coursework_weight_percentage': 0.0,
            'weighted_contribution': 0.0,
            'final_score': round(float(getattr(obj, 'score', 0.0) or 0.0), 2),
            'computed_score_percentage': float(getattr(obj, 'score', 0.0) or 0.0),
        }

    questions = list(parent.questions.all())
    answers = obj.answers or {}
    structured_grades = getattr(obj, 'structured_grades', None) or {}

    total_pts = 0.0
    earned_pts = 0.0
    mcq_total = 0.0
    mcq_earned = 0.0
    structured_total = 0.0
    structured_earned = 0.0
    counted_question_ids = []
    excluded_question_ids = []

    for q in questions:
        q_pts = float(getattr(q, 'points', 0.0) or 0.0)
        total_pts += q_pts
        q_key = str(q.id)
        q_grade_info = structured_grades.get(q_key)
        if q_grade_info is None and q.id in structured_grades:
            q_grade_info = structured_grades.get(q.id)

        include_in_total = True
        if isinstance(q_grade_info, dict) and 'include_in_total' in q_grade_info:
            include_in_total = bool(q_grade_info.get('include_in_total'))

        raw_ans = answers.get(q_key)
        if raw_ans is None and q.id in answers:
            raw_ans = answers.get(q.id)
        ans_text = (raw_ans.get('text', '') if isinstance(raw_ans, dict) else ('' if raw_ans is None else str(raw_ans))).strip()

        q_type = (getattr(q, 'question_type', 'mcq') or 'mcq').lower()
        is_objective = (q_type == 'mcq') if assessment_type == 'exam' else (q_type in ['mcq', 'tf'])

        has_manual_override = (
            (isinstance(q_grade_info, dict) and q_grade_info.get('points_awarded') not in [None, ''])
            or isinstance(q_grade_info, (int, float))
        )

        if is_objective:
            mcq_total += q_pts
            if has_manual_override:
                raw_aw = q_grade_info.get('points_awarded', 0) if isinstance(q_grade_info, dict) else q_grade_info
                try:
                    pts_val = min(max(0.0, float(raw_aw or 0.0)), q_pts)
                except (ValueError, TypeError):
                    pts_val = 0.0
            else:
                expected = getattr(q, 'correct_option', None) if assessment_type == 'exam' else getattr(q, 'correct_answer', None)
                pts_val = q_pts if (raw_ans is not None and expected and ans_text.upper() == str(expected).strip().upper()) else 0.0
            if include_in_total:
                mcq_earned += pts_val
                earned_pts += pts_val
                counted_question_ids.append(q.id)
            else:
                excluded_question_ids.append(q.id)
        else:
            structured_total += q_pts
            if has_manual_override:
                raw_aw = q_grade_info.get('points_awarded', 0) if isinstance(q_grade_info, dict) else q_grade_info
                try:
                    pts_val = min(max(0.0, float(raw_aw or 0.0)), q_pts)
                except (ValueError, TypeError):
                    pts_val = 0.0
            elif assessment_type == 'test' and q_type == 'short':
                expected = getattr(q, 'correct_answer', None)
                pts_val = q_pts if (raw_ans is not None and expected and ans_text.lower() == str(expected).strip().lower()) else 0.0
            else:
                pts_val = 0.0
            if include_in_total:
                structured_earned += pts_val
                earned_pts += pts_val
                counted_question_ids.append(q.id)
            else:
                excluded_question_ids.append(q.id)

    earned_rounded = round(earned_pts, 2)
    total_rounded = round(total_pts, 2)

    configured_max = None
    if assessment_type == 'exam':
        raw_max = getattr(parent, 'max_score', None)
        if raw_max is not None and float(raw_max) > 0:
            configured_max = round(float(raw_max), 2)

    effective_max = configured_max if configured_max is not None else total_rounded
    computed_pct = round((earned_pts / effective_max * 100.0), 2) if effective_max > 0 else 0.0

    exam_weight = 100.0
    coursework_weight = 0.0
    if assessment_type == 'exam':
        raw_ew = getattr(parent, 'exam_weight_percentage', None)
        if raw_ew is not None:
            exam_weight = round(min(max(0.0, float(raw_ew)), 100.0), 2)
            coursework_weight = round(100.0 - exam_weight, 2)

    weighted_contribution = round((computed_pct / 100.0) * exam_weight, 2)

    # When lecturer configures exam max_score (e.g. out of 50, 60, or 100), percentage_score is
    # the exam's normalized percentage against max_score; when max_score is left blank on existing
    # exams, cumulative earned_points stays directly as the final score.
    if assessment_type == 'exam':
        final_score = computed_pct if configured_max is not None else earned_rounded
    else:
        final_score = computed_pct

    return {
        'earned_points': earned_rounded,
        'total_points': total_rounded,
        'configured_max_score': configured_max,
        'effective_max_score': effective_max,
        'mcq_earned_points': round(mcq_earned, 2),
        'mcq_total_points': round(mcq_total, 2),
        'structured_earned_points': round(structured_earned, 2),
        'structured_total_points': round(structured_total, 2),
        'question_count': len(questions),
        'counted_question_ids': counted_question_ids,
        'excluded_question_ids': excluded_question_ids,
        'exam_weight_percentage': exam_weight,
        'coursework_weight_percentage': coursework_weight,
        'weighted_contribution': weighted_contribution,
        'final_score': final_score,
        'computed_score_percentage': computed_pct,
    }


class ExamAttemptSerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    student_username = serializers.CharField(source='student.username', read_only=True)
    student_email = serializers.CharField(source='student.email', read_only=True)
    student_reg_number = serializers.SerializerMethodField()
    registration_number = serializers.SerializerMethodField()
    student_faculty = serializers.SerializerMethodField()
    student_faculty_code = serializers.SerializerMethodField()
    student_phone = serializers.CharField(source='student.phone', read_only=True)
    student_gender = serializers.CharField(source='student.gender', read_only=True)
    academic_year = serializers.SerializerMethodField()
    semester = serializers.SerializerMethodField()
    year_of_study = serializers.SerializerMethodField()
    year = serializers.SerializerMethodField()
    lecturer_name = serializers.SerializerMethodField()
    start_time = serializers.DateTimeField(source='started_at', read_only=True)
    submission_time = serializers.DateTimeField(source='completed_at', read_only=True)
    submission_type_display = serializers.SerializerMethodField()
    exam_title = serializers.CharField(source='exam.title', read_only=True)
    exam_course_code = serializers.CharField(source='exam.course.code', read_only=True)
    exam_course_name = serializers.CharField(source='exam.course.name', read_only=True)
    exam_course_id = serializers.IntegerField(source='exam.course.id', read_only=True)
    exam_course_unit_id = serializers.IntegerField(source='exam.course_unit.id', read_only=True, allow_null=True)
    exam_course_unit_code = serializers.CharField(source='exam.course_unit.code', read_only=True, allow_null=True)
    exam_course_unit_name = serializers.CharField(source='exam.course_unit.name', read_only=True, allow_null=True)
    course_unit_id = serializers.IntegerField(source='exam.course_unit.id', read_only=True, allow_null=True)
    course_unit_code = serializers.CharField(source='exam.course_unit.code', read_only=True, allow_null=True)
    course_unit_name = serializers.CharField(source='exam.course_unit.name', read_only=True, allow_null=True)
    faculty_id = serializers.SerializerMethodField()
    faculty_code = serializers.SerializerMethodField()
    faculty_name = serializers.SerializerMethodField()
    duration_minutes = serializers.IntegerField(source='exam.duration_minutes', read_only=True)
    pass_mark = serializers.SerializerMethodField()
    pass_percentage = serializers.SerializerMethodField()
    is_results_released = serializers.BooleanField(source='exam.is_results_released', read_only=True)
    exam_scheduled_start = serializers.DateTimeField(source='exam.scheduled_start', read_only=True)
    exam_due_date = serializers.DateTimeField(source='exam.due_date', read_only=True)
    started_at_eat = serializers.SerializerMethodField()
    completed_at_eat = serializers.SerializerMethodField()
    security_logs = serializers.SerializerMethodField()
    proctoring_summary = serializers.SerializerMethodField()
    points_breakdown = serializers.SerializerMethodField()
    earned_points = serializers.SerializerMethodField()
    total_points = serializers.SerializerMethodField()
    exam_max_score = serializers.SerializerMethodField()
    effective_max_score = serializers.SerializerMethodField()
    percentage_score = serializers.SerializerMethodField()
    exam_weight_percentage = serializers.SerializerMethodField()
    coursework_weight_percentage = serializers.SerializerMethodField()
    weighted_contribution = serializers.SerializerMethodField()
    excluded_question_ids = serializers.SerializerMethodField()

    class Meta:
        model = ExamAttempt
        fields = '__all__'
        read_only_fields = ('student', 'started_at', 'completed_at', 'score', 'passed')

    def get_started_at_eat(self, obj):
        if not obj.started_at:
            return None
        return timezone.localtime(obj.started_at).strftime('%Y-%m-%d %H:%M:%S EAT')

    def get_completed_at_eat(self, obj):
        if not obj.completed_at:
            return None
        return timezone.localtime(obj.completed_at).strftime('%Y-%m-%d %H:%M:%S EAT')

    def get_pass_mark(self, obj):
        if not obj.exam or obj.exam.pass_mark is None:
            return 0.0
        return float(obj.exam.pass_mark)

    def get_proctoring_summary(self, obj):
        return _build_attempt_proctoring_summary(obj, assessment_type='exam')

    def _get_exam_points(self, obj):
        cache_attr = '_cached_points_breakdown_exam'
        if not hasattr(obj, cache_attr):
            setattr(obj, cache_attr, _compute_attempt_points_breakdown(obj, assessment_type='exam'))
        return getattr(obj, cache_attr)

    def get_points_breakdown(self, obj):
        return self._get_exam_points(obj)

    def get_earned_points(self, obj):
        return self._get_exam_points(obj)['earned_points']

    def get_total_points(self, obj):
        return self._get_exam_points(obj)['total_points']

    def get_exam_max_score(self, obj):
        return self._get_exam_points(obj)['configured_max_score']

    def get_effective_max_score(self, obj):
        return self._get_exam_points(obj)['effective_max_score']

    def get_percentage_score(self, obj):
        return self._get_exam_points(obj)['computed_score_percentage']

    def get_exam_weight_percentage(self, obj):
        return self._get_exam_points(obj)['exam_weight_percentage']

    def get_coursework_weight_percentage(self, obj):
        return self._get_exam_points(obj)['coursework_weight_percentage']

    def get_weighted_contribution(self, obj):
        return self._get_exam_points(obj)['weighted_contribution']

    def get_excluded_question_ids(self, obj):
        return self._get_exam_points(obj)['excluded_question_ids']

    def get_pass_percentage(self, obj):
        if not obj.exam or obj.exam.pass_mark is None:
            return 0.0
        return float(obj.exam.pass_mark)

    def get_security_logs(self, obj):
        from .models import SystemLog
        from django.utils import timezone
        logs_qs = SystemLog.objects.filter(
            user=obj.student
        ).filter(
            models.Q(level__in=['WARNING', 'AUDIT', 'ERROR']) |
            models.Q(action__startswith='EXAM_') |
            models.Q(action__startswith='PROCTORING_')
        )
        if obj.started_at:
            logs_qs = logs_qs.filter(timestamp__gte=obj.started_at - timezone.timedelta(seconds=30))
        if obj.completed_at:
            logs_qs = logs_qs.filter(timestamp__lte=obj.completed_at + timezone.timedelta(minutes=10))
        res = []
        for l in logs_qs.order_by('timestamp'):
            res.append({
                'id': l.id,
                'timestamp': l.timestamp,
                'timestamp_eat': timezone.localtime(l.timestamp).strftime('%Y-%m-%d %H:%M:%S EAT') if l.timestamp else None,
                'action': l.action,
                'level': l.level,
                'details': l.details,
                'ip_address': l.ip_address
            })
        return res

    def get_student_name(self, obj):
        name = obj.student.get_full_name()
        return name if name and name.strip() else obj.student.username

    def get_student_reg_number(self, obj):
        return obj.student.reg_number or obj.student.registration_number or ''

    def get_registration_number(self, obj):
        return obj.student.reg_number or obj.student.registration_number or ''

    def get_faculty_id(self, obj):
        if obj.exam and obj.exam.course and obj.exam.course.faculty_id:
            return obj.exam.course.faculty_id
        if obj.student and obj.student.faculty_id:
            return obj.student.faculty_id
        return None

    def get_faculty_code(self, obj):
        return self.get_student_faculty_code(obj)

    def get_faculty_name(self, obj):
        return self.get_student_faculty(obj)

    def get_student_faculty(self, obj):
        if obj.student and obj.student.faculty:
            return obj.student.faculty.name
        if obj.exam and obj.exam.course and obj.exam.course.faculty:
            return obj.exam.course.faculty.name
        return 'Clarke International University'

    def get_student_faculty_code(self, obj):
        if obj.student and obj.student.faculty:
            return obj.student.faculty.code
        if obj.exam and obj.exam.course and obj.exam.course.faculty:
            return obj.exam.course.faculty.code
        return ''

    def get_academic_year(self, obj):
        return obj.student.academic_year or obj.exam.academic_year or '2026/2027'

    def get_semester(self, obj):
        return obj.student.semester or obj.exam.semester or 1

    def get_year_of_study(self, obj):
        return obj.student.year_of_study or obj.exam.year_of_study or 1

    def get_year(self, obj):
        return obj.student.year_of_study or obj.exam.year_of_study or 1

    def get_submission_type_display(self, obj):
        if not obj.completed_at:
            return 'In Progress'
        return obj.get_submission_type_display_safe()

    def get_lecturer_name(self, obj):
        if obj.exam and obj.exam.lecturer:
            name = obj.exam.lecturer.get_full_name()
            return name if name and name.strip() else obj.exam.lecturer.username
        return 'N/A'

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get('request')
        if not instance.completed_at:
            data['submission_type'] = 'in_progress'
            data['submission_type_display'] = 'In Progress'
        else:
            if not data.get('submission_type') or data.get('submission_type') not in ['manual', 'system', 'security logs']:
                if instance.submission_type == 'manual' and not instance.auto_submitted_reason:
                    data['submission_type'] = 'manual'
                elif instance.submission_type in ['system', 'security logs']:
                    data['submission_type'] = instance.submission_type
                elif instance.auto_submitted_reason:
                    data['submission_type'] = 'security logs' if any(k in instance.auto_submitted_reason.lower() for k in ['tab switch', 'security', 'lockdown']) else 'system'
                else:
                    data['submission_type'] = 'manual' if instance.submission_type == 'manual' else 'system'
            data['submission_type_display'] = instance.get_submission_type_display_safe()
        pass_mark = float(instance.exam.pass_mark) if (instance.exam and instance.exam.pass_mark is not None) else 0.0
        # Exams appear ungraded on submission until reviewed and graded by lecturers / authorized staff!
        if not instance.is_graded:
            data['is_graded'] = False
            data['grading_status'] = 'Ungraded'
            data['passed'] = None
            if request and request.user and request.user.role == 'student':
                data['score'] = None
                data['earned_points'] = None
                data['points_breakdown'] = None
        else:
            data['is_graded'] = True
            data['grading_status'] = 'Graded'
            data['passed'] = bool(float(instance.score or 0.0) >= pass_mark)

        # Mask score for student users if results are NOT released by the Academic Registrar / Lecturer yet (for completed attempts)!
        if request and request.user and request.user.role == 'student':
            if instance.completed_at and not instance.exam.is_results_released:
                data['score'] = None
                data['passed'] = None
                data['answers'] = {}
                data['structured_grades'] = {}
                data['earned_points'] = None
                data['total_points'] = None
                data['percentage_score'] = None
                data['weighted_contribution'] = None
                data['points_breakdown'] = None
                data['results_released'] = False
            else:
                data['results_released'] = True
        else:
            data['results_released'] = True
        return data

# New Test Serializers
class TestQuestionLecturerSerializer(serializers.ModelSerializer):
    class Meta:
        model = TestQuestion
        fields = '__all__'

class TestQuestionStudentSerializer(serializers.ModelSerializer):
    class Meta:
        model = TestQuestion
        fields = ('id', 'test', 'section', 'question_number', 'order_index', 'question_text', 'question_type', 'option_a', 'option_b', 'option_c', 'option_d', 'points')

class TestSerializer(serializers.ModelSerializer):
    course_name = serializers.CharField(source='course.name', read_only=True)
    course_code = serializers.CharField(source='course.code', read_only=True)
    faculty_id = serializers.SerializerMethodField()
    faculty_name = serializers.SerializerMethodField()
    faculty_code = serializers.SerializerMethodField()
    course_unit_name = serializers.CharField(source='course_unit.name', read_only=True, allow_null=True)
    course_unit_code = serializers.CharField(source='course_unit.code', read_only=True, allow_null=True)
    course_unit_course = serializers.IntegerField(source='course_unit.course_id', read_only=True, allow_null=True)
    course_unit_course_code = serializers.CharField(source='course_unit.course.code', read_only=True, allow_null=True)
    course_unit_year = serializers.IntegerField(source='course_unit.year_of_study', read_only=True, allow_null=True)
    course_unit_semester = serializers.IntegerField(source='course_unit.semester', read_only=True, allow_null=True)
    lecturer_name = serializers.CharField(source='lecturer.get_full_name', read_only=True)
    questions_count = serializers.SerializerMethodField()
    attempts_count = serializers.SerializerMethodField()
    additional_courses = serializers.PrimaryKeyRelatedField(many=True, queryset=Course.objects.all(), required=False)
    additional_course_units = serializers.PrimaryKeyRelatedField(many=True, queryset=CourseUnit.objects.all(), required=False)
    additional_course_details = serializers.SerializerMethodField()
    additional_course_unit_details = serializers.SerializerMethodField()
    special_students_details = serializers.SerializerMethodField()
    status = serializers.SerializerMethodField()

    def to_internal_value(self, data):
        mutable_data = data.copy() if hasattr(data, 'copy') else dict(data)
        if 'pass_mark' in mutable_data and 'pass_percentage' not in mutable_data:
            mutable_data['pass_percentage'] = mutable_data['pass_mark']
        elif 'pass_percentage' in mutable_data and 'pass_mark' not in mutable_data:
            mutable_data['pass_mark'] = mutable_data['pass_percentage']
        target_course_ids = mutable_data.get('target_course_ids')
        primary_course = mutable_data.get('course')
        if target_course_ids and isinstance(target_course_ids, list):
            existing_add = list(mutable_data.get('additional_courses') or [])
            combined = set(str(x) for x in existing_add)
            for cid in target_course_ids:
                if str(cid) != str(primary_course):
                    combined.add(str(cid))
            mutable_data['additional_courses'] = [int(x) for x in combined if str(x).isdigit()]

        target_unit_ids = mutable_data.get('target_course_unit_ids')
        primary_unit = mutable_data.get('course_unit')
        if target_unit_ids and isinstance(target_unit_ids, list):
            existing_units = list(mutable_data.get('additional_course_units') or [])
            combined_units = set(str(x) for x in existing_units)
            for uid in target_unit_ids:
                if str(uid) != str(primary_unit):
                    combined_units.add(str(uid))
            mutable_data['additional_course_units'] = [int(x) for x in combined_units if str(x).isdigit()]

        return super().to_internal_value(mutable_data)

    class Meta:
        model = Test
        fields = '__all__'
        read_only_fields = ('lecturer',)

    def validate(self, attrs):
        start = attrs.get('scheduled_start')
        due = attrs.get('due_date')
        if start or due:
            eff_start = start or (self.instance.scheduled_start if self.instance else None)
            eff_due = due or (self.instance.due_date if self.instance else None)
            if eff_start and eff_due and eff_due > eff_start:
                attrs['duration_minutes'] = max(1, int(round((eff_due - eff_start).total_seconds() / 60)))
        elif not self.instance:
            eff_start = attrs.get('scheduled_start')
            eff_due = attrs.get('due_date')
            if eff_start and eff_due and eff_due > eff_start:
                attrs['duration_minutes'] = max(1, int(round((eff_due - eff_start).total_seconds() / 60)))
        return attrs

    def get_special_students_details(self, obj):
        return [
            {
                'id': s.id,
                'username': s.username,
                'name': s.get_full_name() or s.username,
                'reg_number': s.reg_number or s.registration_number or 'N/A',
                'email': s.email
            }
            for s in obj.special_students.all()
        ]

    def get_status(self, obj):
        now = timezone.now()
        if obj.due_date and now > obj.due_date:
            return 'Ended'
        if obj.scheduled_start and now < obj.scheduled_start:
            return 'Scheduled'
        return 'In Progress'

    def get_faculty_id(self, obj):
        if obj.course and obj.course.faculty_id:
            return obj.course.faculty_id
        if obj.course_unit and obj.course_unit.course and obj.course_unit.course.faculty_id:
            return obj.course_unit.course.faculty_id
        return None

    def get_faculty_name(self, obj):
        if obj.course and obj.course.faculty:
            return obj.course.faculty.name
        if obj.course_unit and obj.course_unit.course and obj.course_unit.course.faculty:
            return obj.course_unit.course.faculty.name
        return None

    def get_faculty_code(self, obj):
        if obj.course and obj.course.faculty:
            return obj.course.faculty.code
        if obj.course_unit and obj.course_unit.course and obj.course_unit.course.faculty:
            return obj.course_unit.course.faculty.code
        return None

    def get_questions_count(self, obj):
        count = getattr(obj, '_annotated_questions_count', None)
        if count is not None:
            return count
        return obj.questions.count()

    def get_attempts_count(self, obj):
        count = getattr(obj, '_annotated_attempts_count', None)
        if count is not None:
            return count
        return obj.attempts.count()

    def get_additional_course_details(self, obj):
        return [{'id': c.id, 'name': c.name, 'code': c.code} for c in obj.additional_courses.all()]

    def get_additional_course_unit_details(self, obj):
        return [{'id': u.id, 'name': u.name, 'code': u.code, 'course_id': u.course_id, 'course_code': u.course.code if u.course else ''} for u in obj.additional_course_units.all()]

class TestAttemptSerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    student_username = serializers.CharField(source='student.username', read_only=True)
    student_email = serializers.CharField(source='student.email', read_only=True)
    student_reg_number = serializers.SerializerMethodField()
    registration_number = serializers.SerializerMethodField()
    student_faculty = serializers.SerializerMethodField()
    student_faculty_code = serializers.SerializerMethodField()
    student_phone = serializers.CharField(source='student.phone', read_only=True)
    student_gender = serializers.CharField(source='student.gender', read_only=True)
    academic_year = serializers.SerializerMethodField()
    semester = serializers.SerializerMethodField()
    year_of_study = serializers.SerializerMethodField()
    year = serializers.SerializerMethodField()
    lecturer_name = serializers.SerializerMethodField()
    start_time = serializers.DateTimeField(source='started_at', read_only=True)
    submission_time = serializers.DateTimeField(source='completed_at', read_only=True)
    submission_type_display = serializers.SerializerMethodField()
    test_title = serializers.CharField(source='test.title', read_only=True)
    test_course_code = serializers.CharField(source='test.course.code', read_only=True)
    test_course_name = serializers.CharField(source='test.course.name', read_only=True)
    test_course_id = serializers.IntegerField(source='test.course.id', read_only=True)
    test_course_unit_id = serializers.IntegerField(source='test.course_unit.id', read_only=True, allow_null=True)
    test_course_unit_code = serializers.CharField(source='test.course_unit.code', read_only=True, allow_null=True)
    test_course_unit_name = serializers.CharField(source='test.course_unit.name', read_only=True, allow_null=True)
    course_unit_id = serializers.IntegerField(source='test.course_unit.id', read_only=True, allow_null=True)
    course_unit_code = serializers.CharField(source='test.course_unit.code', read_only=True, allow_null=True)
    course_unit_name = serializers.CharField(source='test.course_unit.name', read_only=True, allow_null=True)
    faculty_id = serializers.SerializerMethodField()
    faculty_code = serializers.SerializerMethodField()
    faculty_name = serializers.SerializerMethodField()
    test_category = serializers.CharField(source='test.category', read_only=True)
    duration_minutes = serializers.IntegerField(source='test.duration_minutes', read_only=True)
    pass_mark = serializers.SerializerMethodField()
    pass_percentage = serializers.SerializerMethodField()
    is_results_released = serializers.BooleanField(source='test.is_results_released', read_only=True)
    test_scheduled_start = serializers.DateTimeField(source='test.scheduled_start', read_only=True)
    test_due_date = serializers.DateTimeField(source='test.due_date', read_only=True)
    started_at_eat = serializers.SerializerMethodField()
    completed_at_eat = serializers.SerializerMethodField()
    security_logs = serializers.SerializerMethodField()
    proctoring_summary = serializers.SerializerMethodField()
    points_breakdown = serializers.SerializerMethodField()
    earned_points = serializers.SerializerMethodField()
    total_points = serializers.SerializerMethodField()
    exam_max_score = serializers.SerializerMethodField()
    effective_max_score = serializers.SerializerMethodField()
    percentage_score = serializers.SerializerMethodField()
    exam_weight_percentage = serializers.SerializerMethodField()
    coursework_weight_percentage = serializers.SerializerMethodField()
    weighted_contribution = serializers.SerializerMethodField()
    excluded_question_ids = serializers.SerializerMethodField()

    class Meta:
        model = TestAttempt
        fields = '__all__'
        read_only_fields = ('student', 'started_at', 'completed_at', 'score', 'passed')

    def get_started_at_eat(self, obj):
        if not obj.started_at:
            return None
        return timezone.localtime(obj.started_at).strftime('%Y-%m-%d %H:%M:%S EAT')

    def get_completed_at_eat(self, obj):
        if not obj.completed_at:
            return None
        return timezone.localtime(obj.completed_at).strftime('%Y-%m-%d %H:%M:%S EAT')

    def get_pass_mark(self, obj):
        if not obj.test:
            return 0.0
        val = obj.test.pass_mark if obj.test.pass_mark is not None else obj.test.pass_percentage
        return float(val) if val is not None else 0.0

    def get_proctoring_summary(self, obj):
        return _build_attempt_proctoring_summary(obj, assessment_type='test')

    def _get_test_points(self, obj):
        cache_attr = '_cached_points_breakdown_test'
        if not hasattr(obj, cache_attr):
            setattr(obj, cache_attr, _compute_attempt_points_breakdown(obj, assessment_type='test'))
        return getattr(obj, cache_attr)

    def get_points_breakdown(self, obj):
        return self._get_test_points(obj)

    def get_earned_points(self, obj):
        return self._get_test_points(obj)['earned_points']

    def get_total_points(self, obj):
        return self._get_test_points(obj)['total_points']

    def get_exam_max_score(self, obj):
        return self._get_test_points(obj)['configured_max_score']

    def get_effective_max_score(self, obj):
        return self._get_test_points(obj)['effective_max_score']

    def get_percentage_score(self, obj):
        return self._get_test_points(obj)['computed_score_percentage']

    def get_exam_weight_percentage(self, obj):
        return self._get_test_points(obj)['exam_weight_percentage']

    def get_coursework_weight_percentage(self, obj):
        return self._get_test_points(obj)['coursework_weight_percentage']

    def get_weighted_contribution(self, obj):
        return self._get_test_points(obj)['weighted_contribution']

    def get_excluded_question_ids(self, obj):
        return self._get_test_points(obj)['excluded_question_ids']

    def get_pass_percentage(self, obj):
        if not obj.test:
            return 0.0
        val = obj.test.pass_percentage if obj.test.pass_percentage is not None else obj.test.pass_mark
        return float(val) if val is not None else 0.0

    def get_security_logs(self, obj):
        from .models import SystemLog
        from django.utils import timezone
        logs_qs = SystemLog.objects.filter(
            user=obj.student
        ).filter(
            models.Q(level__in=['WARNING', 'AUDIT', 'ERROR']) |
            models.Q(action__startswith='TEST_') |
            models.Q(action__startswith='PROCTORING_')
        )
        if obj.started_at:
            logs_qs = logs_qs.filter(timestamp__gte=obj.started_at - timezone.timedelta(seconds=30))
        if obj.completed_at:
            logs_qs = logs_qs.filter(timestamp__lte=obj.completed_at + timezone.timedelta(minutes=10))
        res = []
        for l in logs_qs.order_by('timestamp'):
            res.append({
                'id': l.id,
                'timestamp': l.timestamp,
                'timestamp_eat': timezone.localtime(l.timestamp).strftime('%Y-%m-%d %H:%M:%S EAT') if l.timestamp else None,
                'action': l.action,
                'level': l.level,
                'details': l.details,
                'ip_address': l.ip_address
            })
        return res

    def get_student_name(self, obj):
        name = obj.student.get_full_name()
        return name if name and name.strip() else obj.student.username

    def get_student_reg_number(self, obj):
        return obj.student.reg_number or obj.student.registration_number or ''

    def get_registration_number(self, obj):
        return obj.student.reg_number or obj.student.registration_number or ''

    def get_faculty_id(self, obj):
        if obj.test and obj.test.course and obj.test.course.faculty_id:
            return obj.test.course.faculty_id
        if obj.student and obj.student.faculty_id:
            return obj.student.faculty_id
        return None

    def get_faculty_code(self, obj):
        return self.get_student_faculty_code(obj)

    def get_faculty_name(self, obj):
        return self.get_student_faculty(obj)

    def get_student_faculty(self, obj):
        if obj.student and obj.student.faculty:
            return obj.student.faculty.name
        if obj.test and obj.test.course and obj.test.course.faculty:
            return obj.test.course.faculty.name
        return 'Clarke International University'

    def get_student_faculty_code(self, obj):
        if obj.student and obj.student.faculty:
            return obj.student.faculty.code
        if obj.test and obj.test.course and obj.test.course.faculty:
            return obj.test.course.faculty.code
        return ''

    def get_academic_year(self, obj):
        return obj.student.academic_year or obj.test.academic_year or '2026/2027'

    def get_semester(self, obj):
        return obj.student.semester or obj.test.semester or 1

    def get_year_of_study(self, obj):
        return obj.student.year_of_study or obj.test.year_of_study or 1

    def get_year(self, obj):
        return obj.student.year_of_study or obj.test.year_of_study or 1

    def get_submission_type_display(self, obj):
        if not obj.completed_at:
            return 'In Progress'
        return obj.get_submission_type_display_safe()

    def get_lecturer_name(self, obj):
        if obj.test and obj.test.lecturer:
            name = obj.test.lecturer.get_full_name()
            return name if name and name.strip() else obj.test.lecturer.username
        return 'N/A'

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get('request')
        if not instance.completed_at:
            data['submission_type'] = 'in_progress'
            data['submission_type_display'] = 'In Progress'
        else:
            if not data.get('submission_type') or data.get('submission_type') not in ['manual', 'system', 'security logs']:
                if instance.submission_type == 'manual' and not instance.auto_submitted_reason:
                    data['submission_type'] = 'manual'
                elif instance.submission_type in ['system', 'security logs']:
                    data['submission_type'] = instance.submission_type
                elif instance.auto_submitted_reason:
                    data['submission_type'] = 'security logs' if any(k in instance.auto_submitted_reason.lower() for k in ['tab switch', 'security', 'lockdown']) else 'system'
                else:
                    data['submission_type'] = 'manual' if instance.submission_type == 'manual' else 'system'
            data['submission_type_display'] = instance.get_submission_type_display_safe()
        if instance.test:
            raw_pm = instance.test.pass_mark if instance.test.pass_mark is not None else instance.test.pass_percentage
            pass_mark = float(raw_pm) if raw_pm is not None else 0.0
        else:
            pass_mark = 0.0
        if not instance.is_graded:
            data['is_graded'] = False
            data['grading_status'] = 'Ungraded'
            data['passed'] = None
            if request and request.user and request.user.role == 'student':
                data['score'] = None
                data['earned_points'] = None
                data['points_breakdown'] = None
        else:
            data['is_graded'] = True
            data['grading_status'] = 'Graded'
            data['passed'] = bool(float(instance.score or 0.0) >= pass_mark)

        if request and request.user and request.user.role == 'student':
            if instance.completed_at and not instance.test.is_results_released:
                data['score'] = None
                data['answers'] = {}
                data['structured_grades'] = {}
                data['feedback'] = None
                data['passed'] = None
                data['earned_points'] = None
                data['total_points'] = None
                data['points_breakdown'] = None
                data['results_released'] = False
            else:
                data['results_released'] = True
        else:
            data['results_released'] = True
        return data

class ClassContentSerializer(serializers.ModelSerializer):
    course_code = serializers.CharField(source='course.code', read_only=True)
    course_name = serializers.CharField(source='course.name', read_only=True)
    lecturer_name = serializers.CharField(source='lecturer.username', read_only=True)

    class Meta:
        model = ClassContent
        fields = '__all__'
        read_only_fields = ('lecturer',)

class AttendanceSessionSerializer(serializers.ModelSerializer):
    course_code = serializers.CharField(source='course.code', read_only=True)
    lecturer_name = serializers.CharField(source='lecturer.username', read_only=True)
    records_count = serializers.IntegerField(source='records.count', read_only=True)

    class Meta:
        model = AttendanceSession
        fields = '__all__'
        read_only_fields = ('lecturer', 'code')

class AttendanceRecordSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(source='student.get_full_name', read_only=True)
    course_code = serializers.CharField(source='session.course.code', read_only=True)

    class Meta:
        model = AttendanceRecord
        fields = '__all__'
        read_only_fields = ('student',)

class ClassTimetableSerializer(serializers.ModelSerializer):
    faculty_code = serializers.CharField(source='faculty.code', read_only=True)
    faculty_name = serializers.CharField(source='faculty.name', read_only=True)
    course_code = serializers.CharField(source='course.code', read_only=True)
    course_name = serializers.CharField(source='course.name', read_only=True)
    course_unit_code = serializers.CharField(source='course_unit.code', read_only=True, allow_null=True)
    course_unit_name = serializers.CharField(source='course_unit.name', read_only=True, allow_null=True)
    lecturer_name = serializers.CharField(source='lecturer.get_full_name', read_only=True)

    class Meta:
        model = ClassTimetable
        fields = '__all__'
        read_only_fields = ('created_by', 'created_at')

class ExamTimetableSerializer(serializers.ModelSerializer):
    faculty_code = serializers.CharField(source='faculty.code', read_only=True)
    faculty_name = serializers.CharField(source='faculty.name', read_only=True)
    course_code = serializers.CharField(source='course.code', read_only=True)
    course_name = serializers.CharField(source='course.name', read_only=True)
    course_unit_code = serializers.CharField(source='course_unit.code', read_only=True, allow_null=True)
    course_unit_name = serializers.CharField(source='course_unit.name', read_only=True, allow_null=True)
    lecturer_name = serializers.SerializerMethodField()
    invigilator_name = serializers.CharField(source='invigilator.get_full_name', read_only=True, allow_null=True)
    additional_courses = serializers.PrimaryKeyRelatedField(many=True, queryset=Course.objects.all(), required=False)
    additional_courses_details = serializers.SerializerMethodField()
    assigned_lecturers_details = serializers.SerializerMethodField()
    duration_minutes = serializers.SerializerMethodField()
    linked_exam_id = serializers.SerializerMethodField()
    linked_exam_status = serializers.SerializerMethodField()

    class Meta:
        model = ExamTimetable
        fields = '__all__'
        read_only_fields = ('created_by', 'created_at')
        extra_kwargs = {
            'faculty': {'required': False},
            'title': {'required': False},
        }

    def to_internal_value(self, data):
        mutable = data.copy() if hasattr(data, 'copy') else dict(data)
        course_id = mutable.get('course')
        cu_id = mutable.get('course_unit')
        if not mutable.get('course') and cu_id:
            cu_obj = CourseUnit.objects.filter(id=cu_id).select_related('course', 'course__faculty').first()
            if cu_obj and cu_obj.course_id:
                mutable['course'] = cu_obj.course_id
                course_id = cu_obj.course_id
        if not mutable.get('faculty') and course_id:
            c_obj = Course.objects.filter(id=course_id).first()
            if c_obj and c_obj.faculty_id:
                mutable['faculty'] = c_obj.faculty_id
        if not mutable.get('title'):
            if cu_id:
                cu_obj = CourseUnit.objects.filter(id=cu_id).first()
                if cu_obj:
                    mutable['title'] = f"End of Semester Exam - {cu_obj.name}"
            elif course_id:
                c_obj = Course.objects.filter(id=course_id).first()
                if c_obj:
                    mutable['title'] = f"End of Semester Exam - {c_obj.name}"
        return super().to_internal_value(mutable)

    def validate(self, attrs):
        start_time = attrs.get('start_time') or (self.instance.start_time if self.instance else None)
        end_time = attrs.get('end_time') or (self.instance.end_time if self.instance else None)
        if start_time and end_time and end_time <= start_time:
            raise serializers.ValidationError({
                'end_time': 'Exam stop time cannot be earlier than or equal to start time.'
            })
        return attrs

    def _collect_lecturers(self, obj):
        lecturers = []
        seen_ids = set()
        if obj.lecturer:
            lecturers.append(obj.lecturer)
            seen_ids.add(obj.lecturer.id)
        if obj.course_unit:
            for lec in obj.course_unit.lecturers.all():
                if lec.id not in seen_ids:
                    lecturers.append(lec)
                    seen_ids.add(lec.id)
        if not lecturers and obj.course:
            for lec in User.objects.filter(role='lecturer', assigned_courses=obj.course):
                if lec.id not in seen_ids:
                    lecturers.append(lec)
                    seen_ids.add(lec.id)
        if obj.invigilator and obj.invigilator.id not in seen_ids:
            lecturers.append(obj.invigilator)
            seen_ids.add(obj.invigilator.id)
        return lecturers

    def get_lecturer_name(self, obj):
        if obj.lecturer:
            return obj.lecturer.get_full_name() or obj.lecturer.username
        lecs = self._collect_lecturers(obj)
        if lecs:
            return ", ".join([(l.get_full_name() or l.username) for l in lecs])
        return None

    def get_assigned_lecturers_details(self, obj):
        lecs = self._collect_lecturers(obj)
        return [
            {
                'id': l.id,
                'username': l.username,
                'name': l.get_full_name() or l.username,
                'email': l.email,
                'is_primary': (obj.lecturer_id == l.id)
            }
            for l in lecs
        ]

    def get_additional_courses_details(self, obj):
        if not hasattr(obj, 'additional_courses'):
            return []
        return [
            {
                'id': c.id,
                'code': c.code,
                'name': c.name,
                'faculty_code': c.faculty.code if c.faculty else None,
                'faculty_name': c.faculty.name if c.faculty else None
            }
            for c in obj.additional_courses.all()
        ]

    def get_duration_minutes(self, obj):
        if obj.start_time and obj.end_time:
            from datetime import datetime, date
            dt_start = datetime.combine(date.today(), obj.start_time)
            dt_end = datetime.combine(date.today(), obj.end_time)
            diff = int((dt_end - dt_start).total_seconds() // 60)
            return diff if diff > 0 else 120
        return 120

    def _resolve_linked_exam(self, obj):
        if obj.exam_id:
            return obj.exam
        qs = Exam.objects.filter(course=obj.course)
        if obj.course_unit_id:
            qs = qs.filter(course_unit_id=obj.course_unit_id)
        return qs.order_by('-created_at').first()

    def get_linked_exam_id(self, obj):
        ex = self._resolve_linked_exam(obj)
        return ex.id if ex else None

    def get_linked_exam_status(self, obj):
        ex = self._resolve_linked_exam(obj)
        if not ex:
            return None
        if ex.is_approved_by_dean:
            return 'approved'
        if ex.is_published or ex.is_active:
            return 'published'
        return 'draft'

class SystemLogSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source='user.username', read_only=True, allow_null=True)
    user_role = serializers.CharField(source='user.role', read_only=True, allow_null=True)
    timestamp_eat = serializers.SerializerMethodField()

    class Meta:
        model = SystemLog
        fields = '__all__'

    def get_timestamp_eat(self, obj):
        if not obj.timestamp:
            return None
        return timezone.localtime(obj.timestamp).strftime('%Y-%m-%d %H:%M:%S EAT')

class ProctoringSettingSerializer(serializers.ModelSerializer):
    updated_by_name = serializers.CharField(source='updated_by.username', read_only=True, allow_null=True)

    class Meta:
        model = ProctoringSetting
        fields = '__all__'

class SystemNoticeSettingSerializer(serializers.ModelSerializer):
    title = serializers.CharField(required=False, allow_blank=True, default="System Update in Progress")
    message = serializers.CharField(required=False, allow_blank=True, default="")
    updated_by_name = serializers.CharField(source='updated_by.get_full_name', read_only=True, allow_null=True)
    updated_by_username = serializers.CharField(source='updated_by.username', read_only=True, allow_null=True)

    class Meta:
        model = SystemNoticeSetting
        fields = '__all__'

class ClearanceGateSettingSerializer(serializers.ModelSerializer):
    updated_by_username = serializers.CharField(source='updated_by.username', read_only=True, allow_null=True)
    updated_by_name = serializers.SerializerMethodField()

    class Meta:
        model = ClearanceGateSetting
        fields = (
            'id', 'is_test_50_gate_enabled', 'is_exam_100_gate_enabled',
            'updated_by', 'updated_by_username', 'updated_by_name', 'updated_at'
        )
        read_only_fields = ('id', 'updated_by', 'updated_at')

    def get_updated_by_name(self, obj):
        if obj.updated_by:
            return obj.updated_by.get_full_name() or obj.updated_by.username
        return None


class TemporaryClearanceSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(source='student.get_full_name', read_only=True)
    student_reg_number = serializers.CharField(source='student.registration_number', read_only=True)
    student_email = serializers.CharField(source='student.email', read_only=True)
    faculty_code = serializers.CharField(source='student.faculty.code', read_only=True, allow_null=True)
    granted_by_username = serializers.CharField(source='granted_by.username', read_only=True, allow_null=True)
    is_currently_valid = serializers.BooleanField(read_only=True)

    class Meta:
        model = TemporaryClearance
        fields = '__all__'
        read_only_fields = ('granted_by', 'valid_from', 'expires_at', 'created_at')


class QuestionBankItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = QuestionBankItem
        fields = '__all__'


class QuestionBankSerializer(serializers.ModelSerializer):
    course_code = serializers.CharField(source='course.code', read_only=True)
    course_name = serializers.CharField(source='course.name', read_only=True)
    course_unit_name = serializers.CharField(source='course_unit.name', read_only=True, allow_null=True)
    created_by_name = serializers.CharField(source='created_by.get_full_name', read_only=True)
    items_count = serializers.IntegerField(source='items.count', read_only=True)
    items = QuestionBankItemSerializer(many=True, read_only=True)

    class Meta:
        model = QuestionBank
        fields = '__all__'
        read_only_fields = ('created_by', 'created_at')


class ProctorSnapshotSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(source='student.get_full_name', read_only=True)
    student_reg_number = serializers.CharField(source='student.registration_number', read_only=True)
    student_username = serializers.CharField(source='student.username', read_only=True)
    student_email = serializers.CharField(source='student.email', read_only=True)
    faculty_code = serializers.CharField(source='student.faculty.code', read_only=True, allow_null=True)
    test_title = serializers.CharField(source='test.title', read_only=True, allow_null=True)
    exam_title = serializers.CharField(source='exam.title', read_only=True, allow_null=True)
    assessment_type = serializers.SerializerMethodField()
    assessment_title = serializers.SerializerMethodField()
    course_unit_name = serializers.SerializerMethodField()
    course_unit_code = serializers.SerializerMethodField()
    course_code = serializers.SerializerMethodField()
    course_name = serializers.SerializerMethodField()
    course_id = serializers.SerializerMethodField()
    course_unit_id = serializers.SerializerMethodField()
    faculty_id = serializers.SerializerMethodField()
    faculty_code = serializers.SerializerMethodField()
    faculty_name = serializers.SerializerMethodField()
    category_title = serializers.SerializerMethodField()
    duration_minutes = serializers.SerializerMethodField()
    scheduled_start = serializers.SerializerMethodField()
    due_date = serializers.SerializerMethodField()
    captured_at_eat = serializers.SerializerMethodField()
    effective_prune_at = serializers.SerializerMethodField()
    effective_prune_at_eat = serializers.SerializerMethodField()
    has_explicit_prune_date = serializers.SerializerMethodField()
    days_until_prune = serializers.SerializerMethodField()
    is_due_for_prune = serializers.SerializerMethodField()
    retention_days = serializers.SerializerMethodField()
    image_size_kb = serializers.SerializerMethodField()

    class Meta:
        model = ProctorSnapshot
        fields = '__all__'
        read_only_fields = ('captured_at',)

    def _get_retention_days(self):
        if 'retention_days' in self.context and self.context['retention_days'] is not None:
            return int(self.context['retention_days'])
        if not hasattr(self, '_cached_retention_days'):
            setting = ProctoringSetting.objects.filter(id=1).first()
            val = getattr(setting, 'snapshot_retention_days', 30) if setting else 30
            self._cached_retention_days = 30 if val is None else int(val)
        return self._cached_retention_days

    def _compute_effective_prune_dt(self, obj):
        if obj.prune_at:
            return obj.prune_at
        rdays = self._get_retention_days()
        if rdays > 0 and obj.captured_at:
            return obj.captured_at + timezone.timedelta(days=rdays)
        return None

    def get_captured_at_eat(self, obj):
        if not obj.captured_at:
            return None
        return timezone.localtime(obj.captured_at).strftime('%Y-%m-%d %H:%M:%S EAT')

    def get_effective_prune_at(self, obj):
        dt = self._compute_effective_prune_dt(obj)
        return dt.isoformat() if dt else None

    def get_effective_prune_at_eat(self, obj):
        dt = self._compute_effective_prune_dt(obj)
        if not dt:
            return 'Pinned (No Auto-Prune)'
        return timezone.localtime(dt).strftime('%Y-%m-%d %H:%M:%S EAT')

    def get_has_explicit_prune_date(self, obj):
        return bool(obj.prune_at is not None)

    def get_days_until_prune(self, obj):
        import math
        dt = self._compute_effective_prune_dt(obj)
        if not dt:
            return None
        diff_secs = (dt - timezone.now()).total_seconds()
        if diff_secs <= 0:
            return 0
        return int(math.ceil(diff_secs / 86400.0))

    def get_is_due_for_prune(self, obj):
        dt = self._compute_effective_prune_dt(obj)
        if not dt:
            return False
        return bool(dt <= timezone.now())

    def get_retention_days(self, obj):
        return self._get_retention_days()

    def get_image_size_kb(self, obj):
        raw = obj.image_data or ''
        if not raw:
            return 0.0
        payload = raw.split(',', 1)[1] if ',' in raw else raw
        return round((len(payload) * 0.75) / 1024.0, 1)

    def get_assessment_type(self, obj):
        if obj.exam:
            return 'Exam'
        if obj.test:
            return 'Test'
        return 'Assessment'

    def get_assessment_title(self, obj):
        if obj.exam:
            return obj.exam.title
        if obj.test:
            return obj.test.title
        return 'Ongoing Assessment'

    def get_course_unit_name(self, obj):
        if obj.exam and obj.exam.course_unit:
            return obj.exam.course_unit.name
        if obj.test and obj.test.course_unit:
            return obj.test.course_unit.name
        return None

    def get_course_unit_code(self, obj):
        if obj.exam and obj.exam.course_unit:
            return obj.exam.course_unit.code
        if obj.test and obj.test.course_unit:
            return obj.test.course_unit.code
        return None

    def get_course_code(self, obj):
        if obj.exam and obj.exam.course:
            return obj.exam.course.code
        if obj.test and obj.test.course:
            return obj.test.course.code
        return None

    def get_course_name(self, obj):
        if obj.exam and obj.exam.course:
            return obj.exam.course.name
        if obj.test and obj.test.course:
            return obj.test.course.name
        return None

    def get_course_id(self, obj):
        if obj.exam and obj.exam.course_id:
            return obj.exam.course_id
        if obj.test and obj.test.course_id:
            return obj.test.course_id
        return None

    def get_course_unit_id(self, obj):
        if obj.exam and obj.exam.course_unit_id:
            return obj.exam.course_unit_id
        if obj.test and obj.test.course_unit_id:
            return obj.test.course_unit_id
        return None

    def get_faculty_id(self, obj):
        if obj.exam and obj.exam.course and obj.exam.course.faculty_id:
            return obj.exam.course.faculty_id
        if obj.test and obj.test.course and obj.test.course.faculty_id:
            return obj.test.course.faculty_id
        if obj.student and obj.student.faculty_id:
            return obj.student.faculty_id
        return None

    def get_faculty_code(self, obj):
        if obj.exam and obj.exam.course and obj.exam.course.faculty:
            return obj.exam.course.faculty.code
        if obj.test and obj.test.course and obj.test.course.faculty:
            return obj.test.course.faculty.code
        if obj.student and obj.student.faculty:
            return obj.student.faculty.code
        return ''

    def get_faculty_name(self, obj):
        if obj.exam and obj.exam.course and obj.exam.course.faculty:
            return obj.exam.course.faculty.name
        if obj.test and obj.test.course and obj.test.course.faculty:
            return obj.test.course.faculty.name
        if obj.student and obj.student.faculty:
            return obj.student.faculty.name
        return 'Clarke International University'

    def get_category_title(self, obj):
        u_name = self.get_course_unit_name(obj)
        u_code = self.get_course_unit_code(obj)
        c_code = self.get_course_code(obj)
        prefix = '[EXAM]' if obj.exam else ('[TEST]' if obj.test else '[ASSESSMENT]')
        if u_name and u_code:
            return f"{prefix} {u_name} ({u_code})"
        if u_name:
            return f"{prefix} {u_name}"
        title = self.get_assessment_title(obj)
        if c_code:
            return f"{prefix} {title} ({c_code})"
        return f"{prefix} {title}"

    def get_duration_minutes(self, obj):
        if obj.exam:
            return obj.exam.duration_minutes
        if obj.test:
            return obj.test.duration_minutes
        return None

    def get_scheduled_start(self, obj):
        if obj.exam:
            return obj.exam.scheduled_start
        if obj.test:
            return obj.test.scheduled_start
        return None

    def get_due_date(self, obj):
        if obj.exam:
            return obj.exam.due_date
        if obj.test:
            return obj.test.due_date
        return None


class NotificationSerializer(serializers.ModelSerializer):
    sender_name = serializers.SerializerMethodField()
    recipient_name = serializers.SerializerMethodField()

    class Meta:
        model = Notification
        fields = [
            'id', 'recipient', 'recipient_name', 'sender', 'sender_name',
            'title', 'message', 'notification_type', 'action_url',
            'is_read', 'metadata', 'created_at'
        ]
        read_only_fields = ['id', 'created_at']

    def get_sender_name(self, obj):
        if obj.sender:
            return obj.sender.get_full_name() or obj.sender.username
        return 'System Notification'

    def get_recipient_name(self, obj):
        if obj.recipient:
            return obj.recipient.get_full_name() or obj.recipient.username
        return ''


class ProctorMessageSerializer(serializers.ModelSerializer):
    proctor_name = serializers.SerializerMethodField()
    student_name = serializers.SerializerMethodField()

    class Meta:
        model = ProctorMessage
        fields = [
            'id', 'student', 'student_name', 'proctor', 'proctor_name',
            'exam', 'test', 'action_type', 'message',
            'is_acknowledged', 'acknowledged_at', 'created_at'
        ]
        read_only_fields = ['id', 'created_at']

    def get_proctor_name(self, obj):
        if obj.proctor:
            return obj.proctor.get_full_name() or obj.proctor.username
        return 'Exam Proctor Officer'

    def get_student_name(self, obj):
        if obj.student:
            return obj.student.get_full_name() or obj.student.username
        return ''


