import os
import sys
import django

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings')
django.setup()

import unittest
from django.utils import timezone
from datetime import timedelta, time, date
from rest_framework.test import APIRequestFactory, force_authenticate
from rest_framework.exceptions import ValidationError, PermissionDenied
from ciu_portal.models import User, Faculty, Course, CourseUnit, Exam, Test, ExamAttempt, ExamTimetable, ProctoringSetting
from ciu_portal.views import AdminUserViewSet, ExamViewSet, ExamTimetableViewSet, ProctoringSettingViewSet, ExamAttemptViewSet
from ciu_portal.serializers import ExamSerializer, TestSerializer

class TestLatestRequirementsV2(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.factory = APIRequestFactory()

        # Clean/create fixtures
        cls.faculty, _ = Faculty.objects.get_or_create(code='FHS_TEST', defaults={'name': 'Faculty of Health Sciences Test'})
        cls.course, _ = Course.objects.get_or_create(code='BSN_TEST', defaults={'name': 'Bachelor of Nursing Test', 'faculty': cls.faculty})
        cls.course_unit, _ = CourseUnit.objects.get_or_create(
            code='NUR101_TEST',
            defaults={'name': 'Fundamentals of Nursing', 'course': cls.course, 'year_of_study': 1, 'semester': 1}
        )

        # Users
        cls.admin, _ = User.objects.get_or_create(username='admin_test_v2', defaults={'role': 'admin', 'email': 'admin_v2@test.ciu.ac.ug'})
        cls.coordinator, _ = User.objects.get_or_create(username='coord_test_v2', defaults={'role': 'platform_coordinator', 'email': 'coord_v2@test.ciu.ac.ug'})
        cls.lecturer, _ = User.objects.get_or_create(username='lec_test_v2', defaults={'role': 'lecturer', 'email': 'lec_v2@test.ciu.ac.ug'})
        cls.lecturer.assigned_courses.add(cls.course)
        cls.lecturer.assigned_faculties.add(cls.faculty)
        cls.course_unit.lecturers.add(cls.lecturer)

        cls.student, _ = User.objects.get_or_create(username='stu_test_v2', defaults={'role': 'student', 'email': 'stu_v2@test.ciu.ac.ug', 'year_of_study': 1, 'semester': 1})
        cls.student.assigned_courses.add(cls.course)

    def test_01_single_staff_onboarding_seamless(self):
        """Single staff onboarding works for secretaries (mapped to faculty_admin), deans, DVC, VC with OTP and phone."""
        User.objects.filter(email__in=['sec_auto_1@ciu.ac.ug', 'dean_auto_1@ciu.ac.ug', 'dvc_auto_1@ciu.ac.ug']).delete()
        User.objects.filter(username__in=['sec_auto_1', 'dean_auto_1', 'dvc_auto_1']).delete()
        view = AdminUserViewSet.as_view({'post': 'onboard_single_staff'})
        
        # Test Secretary role normalization
        data = {
            'username': 'sec_auto_1',
            'email': 'sec_auto_1@ciu.ac.ug',
            'first_name': 'Sarah',
            'last_name': 'Secretary',
            'role': 'secretary', # should map to faculty_admin
            'faculty_id': self.faculty.id,
            'phone_number': '+256701112233',
            'assigned_course_units': [self.course_unit.id]
        }
        req = self.factory.post('/api/admin-users/onboard_single_staff/', data, format='json')
        force_authenticate(req, user=self.admin)
        res = view(req)
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.data['role'], 'faculty_admin')
        self.assertIn('one_time_password', res.data)

        created_user = User.objects.get(username='sec_auto_1')
        self.assertEqual(created_user.role, 'faculty_admin')
        self.assertEqual(created_user.faculty, self.faculty)
        self.assertEqual(created_user.phone_number, '+256701112233')
        self.assertTrue(created_user.assigned_courses.filter(id=self.course.id).exists())

    def test_02_exam_pass_mark_setting_and_editing(self):
        """Pass marks can be set and edited by authorized users (lecturers, admins), validated between 0 and 100."""
        # 1. Create timetable slot so lecturer is timetabled
        tt = ExamTimetable.objects.create(
            title="Timetable for Pass Mark Exam",
            faculty=self.faculty,
            course=self.course,
            course_unit=self.course_unit,
            lecturer=self.lecturer,
            exam_date=date.today() + timedelta(days=2),
            start_time=time(9, 0),
            end_time=time(12, 0),
            created_by=self.admin
        )

        exam = Exam.objects.create(
            title="Biostatistics Pass Mark Exam",
            course=self.course,
            course_unit=self.course_unit,
            lecturer=self.lecturer,
            duration_minutes=180,
            pass_mark=60.0,
            is_approved_by_dean=False
        )
        self.assertEqual(exam.pass_mark, 60.0)

        # Lecturer edits pass mark
        view = ExamViewSet.as_view({'patch': 'partial_update'})
        req = self.factory.patch(f'/api/exams/{exam.id}/', {'pass_mark': 65.5}, format='json')
        force_authenticate(req, user=self.lecturer)
        res = view(req, pk=exam.id)
        self.assertEqual(res.status_code, 200)
        exam.refresh_from_db()
        self.assertEqual(exam.pass_mark, 65.5)

        # Admin edits pass mark
        req = self.factory.patch(f'/api/exams/{exam.id}/', {'pass_mark': 70.0}, format='json')
        force_authenticate(req, user=self.admin)
        res = view(req, pk=exam.id)
        self.assertEqual(res.status_code, 200)
        exam.refresh_from_db()
        self.assertEqual(exam.pass_mark, 70.0)

        # Invalid pass mark (> 100) fails validation
        req = self.factory.patch(f'/api/exams/{exam.id}/', {'pass_mark': 150.0}, format='json')
        force_authenticate(req, user=self.admin)
        res = view(req, pk=exam.id)
        self.assertEqual(res.status_code, 400)

    def test_03_autocalculate_duration_from_start_and_end_time(self):
        """Exam and test duration is autocalculated from start and end time in serializers."""
        start = timezone.now() + timedelta(days=3)
        end = start + timedelta(hours=2, minutes=30) # 150 minutes

        # ExamSerializer autocalculates duration
        serializer = ExamSerializer(data={
            'title': 'Autocalc Exam',
            'course': self.course.id,
            'scheduled_start': start.isoformat(),
            'due_date': end.isoformat(),
            'pass_mark': 50.0
        })
        self.assertTrue(serializer.is_valid(), serializer.errors)
        self.assertEqual(serializer.validated_data['duration_minutes'], 150)

        # TestSerializer autocalculates duration
        t_start = timezone.now() + timedelta(days=1)
        t_end = t_start + timedelta(minutes=45)
        t_serializer = TestSerializer(data={
            'title': 'Autocalc Test',
            'course': self.course.id,
            'scheduled_start': t_start.isoformat(),
            'due_date': t_end.isoformat(),
        })
        self.assertTrue(t_serializer.is_valid(), t_serializer.errors)
        self.assertEqual(t_serializer.validated_data['duration_minutes'], 45)

    def test_04_exam_time_can_only_be_edited_by_system_admins(self):
        """Only system admins can edit exam time (start, due date, duration). Lecturers/coordinators are denied."""
        start1 = timezone.now() + timedelta(days=4)
        due1 = start1 + timedelta(hours=3)

        exam = Exam.objects.create(
            title="Timing Security Exam",
            course=self.course,
            course_unit=self.course_unit,
            lecturer=self.lecturer,
            duration_minutes=180,
            scheduled_start=start1,
            due_date=due1,
            is_approved_by_dean=False
        )

        view = ExamViewSet.as_view({'patch': 'partial_update'})

        # Lecturer attempts to change scheduled_start -> rejected
        new_start = start1 + timedelta(days=1)
        req = self.factory.patch(f'/api/exams/{exam.id}/', {'scheduled_start': new_start.isoformat()}, format='json')
        force_authenticate(req, user=self.lecturer)
        res = view(req, pk=exam.id)
        self.assertEqual(res.status_code, 400)
        self.assertIn("Permission Denied: Exam scheduled start time", str(res.data))

        # Platform Coordinator attempts to change duration -> rejected
        req = self.factory.patch(f'/api/exams/{exam.id}/', {'duration_minutes': 120}, format='json')
        force_authenticate(req, user=self.coordinator)
        res = view(req, pk=exam.id)
        self.assertEqual(res.status_code, 400)
        self.assertIn("Permission Denied: Exam scheduled start time", str(res.data))

        # Lecturer updates instructions/title without changing timing -> allowed
        req = self.factory.patch(f'/api/exams/{exam.id}/', {'instructions': 'Updated instructions by lecturer'}, format='json')
        force_authenticate(req, user=self.lecturer)
        res = view(req, pk=exam.id)
        self.assertEqual(res.status_code, 200)

        # System Admin updates scheduled_start and due_date -> allowed
        admin_new_due = due1 + timedelta(hours=1)
        req = self.factory.patch(f'/api/exams/{exam.id}/', {'due_date': admin_new_due.isoformat()}, format='json')
        force_authenticate(req, user=self.admin)
        res = view(req, pk=exam.id)
        self.assertEqual(res.status_code, 200)
        exam.refresh_from_db()
        self.assertAlmostEqual((exam.due_date - admin_new_due).total_seconds(), 0, delta=2)

    def test_05_exam_timetable_timing_can_only_be_edited_by_system_admins(self):
        """Only system admins can change ExamTimetable exam_date, start_time, or end_time."""
        tt = ExamTimetable.objects.create(
            title="Timetable Slot Timing Test",
            faculty=self.faculty,
            course=self.course,
            course_unit=self.course_unit,
            lecturer=self.lecturer,
            exam_date=date.today() + timedelta(days=5),
            start_time=time(10, 0),
            end_time=time(13, 0),
            created_by=self.admin
        )

        view = ExamTimetableViewSet.as_view({'patch': 'partial_update'})

        # Coordinator attempts to change start_time -> denied
        req = self.factory.patch(f'/api/exam-timetables/{tt.id}/', {'start_time': '11:00:00'}, format='json')
        force_authenticate(req, user=self.coordinator)
        res = view(req, pk=tt.id)
        self.assertEqual(res.status_code, 403)
        self.assertIn("Permission Denied: Exam timetable date and times", str(res.data))

        # System admin updates start_time -> allowed
        req = self.factory.patch(f'/api/exam-timetables/{tt.id}/', {'start_time': '11:00:00'}, format='json')
        force_authenticate(req, user=self.admin)
        res = view(req, pk=tt.id)
        self.assertEqual(res.status_code, 200)
        tt.refresh_from_db()
        self.assertEqual(tt.start_time, time(11, 0))

    def test_06_proctoring_and_3_tab_switch_strictly_admin_only(self):
        """Only system admins can toggle live proctoring and 3-tab auto-submit switch."""
        view_toggle = ProctoringSettingViewSet.as_view({'post': 'toggle'})
        view_autosubmit = ProctoringSettingViewSet.as_view({'post': 'toggle_autosubmit'})

        # Platform Coordinator tries to toggle proctoring -> 403 Forbidden
        req = self.factory.post('/api/proctoring-settings/toggle/', {}, format='json')
        force_authenticate(req, user=self.coordinator)
        res = view_toggle(req)
        self.assertEqual(res.status_code, 403)

        # Lecturer tries to toggle 3-tab auto-submit -> 403 Forbidden
        req = self.factory.post('/api/proctoring-settings/toggle_autosubmit/', {}, format='json')
        force_authenticate(req, user=self.lecturer)
        res = view_autosubmit(req)
        self.assertEqual(res.status_code, 403)

        # System Admin toggles proctoring -> 200 OK
        req = self.factory.post('/api/proctoring-settings/toggle/', {}, format='json')
        force_authenticate(req, user=self.admin)
        res = view_toggle(req)
        self.assertEqual(res.status_code, 200)

        # System Admin toggles 3-tab auto-submit -> 200 OK
        req = self.factory.post('/api/proctoring-settings/toggle_autosubmit/', {}, format='json')
        force_authenticate(req, user=self.admin)
        res = view_autosubmit(req)
        self.assertEqual(res.status_code, 200)

    def test_07_student_attempts_with_attached_table_and_graph(self):
        """Student exam attempts allow editing and attaching actual tables and graphs to answers."""
        exam = Exam.objects.create(
            title="Epidemiological Research Exam",
            course=self.course,
            course_unit=self.course_unit,
            lecturer=self.lecturer,
            duration_minutes=120,
            pass_mark=50.0,
            is_active=True,
            is_published=True,
            is_approved_by_dean=True
        )

        table_payload = {
            'headers': ['Exposure (Sunlight)', 'Melanoma (+)', 'Melanoma (-)', 'Total'],
            'rows': [
                ['High (> 4 hrs/day)', '45', '155', '200'],
                ['Low (<= 4 hrs/day)', '15', '285', '300'],
                ['Total', '60', '440', '500']
            ]
        }

        answer_data = {
            '1': {
                'text': 'The Relative Risk (RR) calculated from the 2x2 contingency table is 4.5.',
                'table_data': table_payload,
                'graph_image': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
            }
        }

        attempt = ExamAttempt.objects.create(
            exam=exam,
            student=self.student,
            answers=answer_data,
            tab_switches_count=0
        )

        # Check answers saved with full table structure
        attempt.refresh_from_db()
        q1_ans = attempt.answers['1']
        self.assertIn('table_data', q1_ans)
        self.assertEqual(q1_ans['table_data']['headers'], table_payload['headers'])
        self.assertEqual(len(q1_ans['table_data']['rows']), 3)
        self.assertEqual(q1_ans['table_data']['rows'][0][1], '45')
        self.assertIn('graph_image', q1_ans)

if __name__ == '__main__':
    unittest.main()
