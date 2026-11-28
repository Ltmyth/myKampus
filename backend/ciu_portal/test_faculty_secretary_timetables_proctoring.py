import os
import sys
import django

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings')
django.setup()

import unittest
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate
from ciu_portal.models import (
    User, Faculty, Course, CourseUnit, Exam, Test, Question, TestQuestion,
    ExamAttempt, TestAttempt, ExamTimetable, ProctorSnapshot
)
from ciu_portal.views import (
    ExamViewSet, TestViewSet, FacultyViewSet, ExamTimetableViewSet,
    ProctoringMonitorViewSet
)
from ciu_portal.serializers import UserSerializer, AdminUserSerializer

class TestFacultySecretaryTimetablesProctoring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.factory = APIRequestFactory()

        # Faculties
        cls.faculty_bus, _ = Faculty.objects.get_or_create(code='FBA_SEC_TEST', defaults={'name': 'Faculty of Business Admin Sec Test'})
        cls.faculty_sci, _ = Faculty.objects.get_or_create(code='FST_SEC_TEST', defaults={'name': 'Faculty of Science Sec Test'})

        # Courses
        cls.course_acc, _ = Course.objects.get_or_create(code='BBA_ACC_TEST', defaults={'name': 'Accounting Sec Test', 'faculty': cls.faculty_bus})
        cls.unit_acc, _ = CourseUnit.objects.get_or_create(
            code='ACC101_SEC',
            defaults={'name': 'Financial Accounting Sec Test', 'course': cls.course_acc, 'year_of_study': 1, 'semester': 1}
        )

        # Users
        cls.admin, _ = User.objects.get_or_create(username='admin_sec_perm_test', defaults={'role': 'admin', 'email': 'admin_sec@ciu.ac.ug'})
        cls.registrar, _ = User.objects.get_or_create(username='registrar_sec_test', defaults={'role': 'registrar', 'email': 'registrar_sec@ciu.ac.ug'})
        cls.coordinator, _ = User.objects.get_or_create(username='coord_sec_test', defaults={'role': 'platform_coordinator', 'email': 'coord_sec@ciu.ac.ug'})
        cls.secretary, _ = User.objects.get_or_create(username='sec_perm_test', defaults={'role': 'faculty_admin', 'email': 'sec_perm@ciu.ac.ug', 'faculty': cls.faculty_bus})
        cls.faculty_bus.secretary = cls.secretary
        cls.faculty_bus.save()

        cls.lecturer, _ = User.objects.get_or_create(username='lec_sec_perm_test', defaults={'role': 'lecturer', 'email': 'lec_sec_perm@ciu.ac.ug', 'faculty': cls.faculty_bus})
        cls.lecturer.assigned_courses.add(cls.course_acc)
        cls.unit_acc.lecturers.add(cls.lecturer)

        cls.student, _ = User.objects.get_or_create(
            username='stu_sec_perm_test',
            defaults={'role': 'student', 'email': 'stu_sec_perm@ciu.ac.ug', 'faculty': cls.faculty_bus, 'tuition_paid_percentage': 100.0}
        )

    def test_01_faculty_secretary_cannot_create_exam_timetable(self):
        """Verify that faculty secretary cannot create exam timetables (403 Forbidden)"""
        start = timezone.now() + timezone.timedelta(days=2)
        end = start + timezone.timedelta(hours=2)
        data = {
            'faculty': self.faculty_bus.id,
            'course': self.course_acc.id,
            'course_unit': self.unit_acc.id,
            'exam_type': 'regular',
            'paper_type': 'main',
            'exam_date': start.date().isoformat(),
            'start_time': start.time().strftime('%H:%M:%S'),
            'end_time': end.time().strftime('%H:%M:%S'),
            'venue': 'Main Hall',
            'lecturer': self.lecturer.id,
            'invigilator': self.lecturer.id
        }
        req = self.factory.post('/exam-timetables/', data, format='json')
        force_authenticate(req, user=self.secretary)
        view = ExamTimetableViewSet.as_view({'post': 'create'})
        res = view(req)
        self.assertEqual(res.status_code, 403)

    def test_02_lecturer_cannot_create_exam_timetable(self):
        """Verify that lecturers cannot create exam timetables (403 Forbidden)"""
        start = timezone.now() + timezone.timedelta(days=3)
        end = start + timezone.timedelta(hours=2)
        data = {
            'faculty': self.faculty_bus.id,
            'course': self.course_acc.id,
            'course_unit': self.unit_acc.id,
            'exam_type': 'regular',
            'paper_type': 'main',
            'exam_date': start.date().isoformat(),
            'start_time': start.time().strftime('%H:%M:%S'),
            'end_time': end.time().strftime('%H:%M:%S'),
            'venue': 'Room 102',
            'lecturer': self.lecturer.id,
            'invigilator': self.lecturer.id
        }
        req = self.factory.post('/exam-timetables/', data, format='json')
        force_authenticate(req, user=self.lecturer)
        view = ExamTimetableViewSet.as_view({'post': 'create'})
        res = view(req)
        self.assertEqual(res.status_code, 403)

    def test_03_registrar_can_create_exam_timetable(self):
        """Verify that Academic Registrar can create exam timetables"""
        start = timezone.now() + timezone.timedelta(days=4)
        end = start + timezone.timedelta(hours=2)
        data = {
            'faculty': self.faculty_bus.id,
            'course': self.course_acc.id,
            'course_unit': self.unit_acc.id,
            'exam_type': 'regular',
            'paper_type': 'main',
            'exam_date': start.date().isoformat(),
            'start_time': start.time().strftime('%H:%M:%S'),
            'end_time': end.time().strftime('%H:%M:%S'),
            'venue': 'Auditorium A',
            'lecturer': self.lecturer.id,
            'invigilator': self.lecturer.id
        }
        req = self.factory.post('/exam-timetables/', data, format='json')
        force_authenticate(req, user=self.registrar)
        view = ExamTimetableViewSet.as_view({'post': 'create'})
        res = view(req)
        self.assertIn(res.status_code, [200, 201])
        self.assertTrue(ExamTimetable.objects.filter(course_unit=self.unit_acc).exists())

    def test_04_faculty_secretary_cannot_create_exam(self):
        """Verify that faculty secretary cannot create exams (403 Forbidden)"""
        data = {
            'title': 'Secretary Created Exam Test',
            'course': self.course_acc.id,
            'course_unit': self.unit_acc.id,
            'duration_minutes': 120,
            'pass_mark': 50.0
        }
        req = self.factory.post('/exams/', data, format='json')
        force_authenticate(req, user=self.secretary)
        view = ExamViewSet.as_view({'post': 'create'})
        res = view(req)
        self.assertEqual(res.status_code, 403)

    def test_05_dynamic_assigned_faculties_query(self):
        """Verify that User.get_assigned_faculties_qs() dynamically returns assigned faculties across reassignments"""
        # Initially secretary of faculty_bus
        qs = self.secretary.get_assigned_faculties_qs()
        self.assertTrue(qs.filter(id=self.faculty_bus.id).exists())

        # Reassign secretary to faculty_sci as well
        self.secretary.assigned_faculties.add(self.faculty_sci)
        qs_updated = self.secretary.get_assigned_faculties_qs()
        self.assertTrue(qs_updated.filter(id=self.faculty_sci.id).exists())
        self.assertTrue(qs_updated.filter(id=self.faculty_bus.id).exists())

        # Serializer includes dynamic assigned_faculty_details
        ser_data = UserSerializer(self.secretary).data
        fac_codes = [f['code'] for f in ser_data.get('assigned_faculty_details', [])]
        self.assertIn(self.faculty_bus.code, fac_codes)
        self.assertIn(self.faculty_sci.code, fac_codes)

    def test_06_lecturer_live_proctoring_feed(self):
        """Verify that lecturer can view live proctoring feeds for their exams and tests"""
        # Create an exam with this lecturer
        exam, _ = Exam.objects.get_or_create(
            title='Lec Proctoring Exam Test',
            defaults={
                'course': self.course_acc,
                'course_unit': self.unit_acc,
                'lecturer': self.lecturer,
                'duration_minutes': 60,
                'pass_mark': 50.0,
                'is_approved_by_dean': True
            }
        )
        # Create an attempt
        attempt, _ = ExamAttempt.objects.get_or_create(
            student=self.student,
            exam=exam,
            defaults={'answers': {}}
        )
        # Create proctoring snapshot
        pm, _ = ProctorSnapshot.objects.get_or_create(
            student=self.student,
            exam=exam,
            attempt_id=attempt.id,
            defaults={'image_data': 'data:image/jpeg;base64,sample', 'assessment_type': 'exam'}
        )

        req = self.factory.get('/proctoring-monitor/')
        force_authenticate(req, user=self.lecturer)
        view = ProctoringMonitorViewSet.as_view({'get': 'list'})
        res = view(req)
        self.assertEqual(res.status_code, 200)
        results = res.data if isinstance(res.data, list) else res.data.get('results', [])
        ids = [item.get('id') for item in results]
        self.assertIn(pm.id, ids)

if __name__ == '__main__':
    unittest.main()
