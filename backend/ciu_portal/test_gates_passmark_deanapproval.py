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
    ExamAttempt, TestAttempt, ClearanceGateSetting
)
from ciu_portal.views import ExamViewSet, TestViewSet, ClearanceGateSettingViewSet
from ciu_portal.serializers import ExamAttemptSerializer, TestAttemptSerializer
from ciu_portal.clearance import check_student_clearance

class TestGatesPassmarkDeanApproval(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.factory = APIRequestFactory()

        # Faculties
        cls.faculty_health, _ = Faculty.objects.get_or_create(code='FHS_TEST_G', defaults={'name': 'Faculty of Health Sciences Test Gates'})
        cls.faculty_tech, _ = Faculty.objects.get_or_create(code='FST_TEST_G', defaults={'name': 'Faculty of Science & Tech Test Gates'})

        # Courses
        cls.course_nursing, _ = Course.objects.get_or_create(code='BSN_TEST_G', defaults={'name': 'Bachelor of Nursing Test Gates', 'faculty': cls.faculty_health})
        cls.course_cs, _ = Course.objects.get_or_create(code='BCS_TEST_G', defaults={'name': 'Bachelor of Computer Science Test Gates', 'faculty': cls.faculty_tech})

        # Course Units
        cls.unit_nursing, _ = CourseUnit.objects.get_or_create(
            code='NUR201_G',
            defaults={'name': 'Pharmacology Test Gates', 'course': cls.course_nursing, 'year_of_study': 2, 'semester': 1}
        )
        cls.unit_cs, _ = CourseUnit.objects.get_or_create(
            code='CS201_G',
            defaults={'name': 'Data Structures Test Gates', 'course': cls.course_cs, 'year_of_study': 2, 'semester': 1}
        )

        # Users
        cls.admin, _ = User.objects.get_or_create(username='admin_gates_test', defaults={'role': 'admin', 'email': 'admin_gates@ciu.ac.ug'})
        cls.coordinator, _ = User.objects.get_or_create(username='coord_gates_test', defaults={'role': 'platform_coordinator', 'email': 'coord_gates@ciu.ac.ug'})
        cls.dean_health, _ = User.objects.get_or_create(username='dean_health_test', defaults={'role': 'dean', 'email': 'dean_health@ciu.ac.ug', 'faculty': cls.faculty_health})
        cls.faculty_health.dean = cls.dean_health
        cls.faculty_health.save()

        cls.dean_tech, _ = User.objects.get_or_create(username='dean_tech_test', defaults={'role': 'dean', 'email': 'dean_tech@ciu.ac.ug', 'faculty': cls.faculty_tech})
        cls.faculty_tech.dean = cls.dean_tech
        cls.faculty_tech.save()

        cls.lecturer, _ = User.objects.get_or_create(username='lec_gates_test', defaults={'role': 'lecturer', 'email': 'lec_gates@ciu.ac.ug', 'faculty': cls.faculty_health})
        cls.lecturer.assigned_courses.add(cls.course_nursing)
        cls.unit_nursing.lecturers.add(cls.lecturer)

        cls.student, _ = User.objects.get_or_create(
            username='stu_gates_test',
            defaults={
                'role': 'student',
                'email': 'stu_gates@ciu.ac.ug',
                'faculty': cls.faculty_health,
                'tuition_paid_percentage': 0.0,
                'year_of_study': 2,
                'semester': 1
            }
        )
        cls.student.assigned_courses.add(cls.course_nursing)
        cls.student.tuition_paid_percentage = 0.0
        cls.student.save()

    def test_01_clearance_gates_off_allows_all_students_to_attempt(self):
        """When 50% test gate and 100% exam gate switches are turned OFF, students can attempt assessments even with 0% tuition."""
        gates = ClearanceGateSetting.get_settings()
        gates.is_test_50_gate_enabled = False
        gates.is_exam_100_gate_enabled = False
        gates.save()

        # Check clearance function
        clearance = check_student_clearance(self.student)
        self.assertTrue(clearance['is_test_cleared'])
        self.assertTrue(clearance['is_exam_cleared'])
        self.assertFalse(clearance['is_test_50_gate_enabled'])
        self.assertFalse(clearance['is_exam_100_gate_enabled'])

        # Create published, approved exam
        ExamAttempt.objects.filter(student=self.student).delete()
        TestAttempt.objects.filter(student=self.student).delete()

        exam = Exam.objects.create(
            course=self.course_nursing,
            course_unit=self.unit_nursing,
            lecturer=self.lecturer,
            title="Gate Off Final Exam",
            duration_minutes=60,
            is_active=True,
            is_published=True,
            is_approved_by_dean=True,
            review_status='approved',
            pass_mark=50.0,
            year_of_study=2,
            semester=1
        )
        Question.objects.create(exam=exam, section='A', question_text='Exam Q1', points=10)

        # Student starts exam attempt
        view = ExamViewSet.as_view({'post': 'start_attempt'})
        req = self.factory.post(f'/api/exams/{exam.id}/start_attempt/')
        force_authenticate(req, user=self.student)
        res = view(req, pk=exam.id)
        self.assertIn(res.status_code, [200, 201])
        self.assertEqual(res.data['exam'], exam.id)

        # Create published test
        test_obj = Test.objects.create(
            course=self.course_nursing,
            course_unit=self.unit_nursing,
            lecturer=self.lecturer,
            title="Gate Off Continuous Test",
            duration_minutes=30,
            is_published=True,
            pass_percentage=50.0,
            pass_mark=50.0,
            year_of_study=2,
            semester=1
        )
        TestQuestion.objects.create(test=test_obj, section='A', question_text='Test Q1', points=5)

        # Student starts test attempt
        test_view = TestViewSet.as_view({'post': 'start_attempt'})
        t_req = self.factory.post(f'/api/tests/{test_obj.id}/start_attempt/')
        force_authenticate(t_req, user=self.student)
        t_res = test_view(t_req, pk=test_obj.id)
        self.assertIn(t_res.status_code, [200, 201])

        # Restore gates for further testing
        gates.is_test_50_gate_enabled = True
        gates.is_exam_100_gate_enabled = True
        gates.save()

    def test_02_set_pass_mark_respected_and_represented_in_scorecard(self):
        """Set exam or test passmark is respected in scorecard preview, serializers, and attempt models."""
        # Create an exam with custom pass mark 65.0%
        exam = Exam.objects.create(
            course=self.course_nursing,
            course_unit=self.unit_nursing,
            lecturer=self.lecturer,
            title="Pass Mark 65 Exam",
            duration_minutes=60,
            is_active=True,
            is_published=True,
            is_approved_by_dean=True,
            review_status='approved',
            pass_mark=65.0,
            year_of_study=2,
            semester=1
        )
        self.assertEqual(exam.pass_mark, 65.0)
        self.assertEqual(exam.pass_percentage, 65.0)

        # Scorecard preview for exam
        view = ExamViewSet.as_view({'get': 'preview_scorecard'})
        req = self.factory.get(f'/api/exams/{exam.id}/preview_scorecard/')
        force_authenticate(req, user=self.lecturer)
        res = view(req, pk=exam.id)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['pass_mark'], 65.0)
        self.assertEqual(res.data['pass_percentage'], 65.0)

        # Create exam attempt
        ExamAttempt.objects.filter(student=self.student, exam=exam).delete()
        attempt = ExamAttempt.objects.create(
            student=self.student,
            exam=exam,
            score=60.0,
            passed=False,
            is_graded=True,
            completed_at=timezone.now()
        )
        serializer_data = ExamAttemptSerializer(attempt).data
        self.assertEqual(serializer_data['pass_mark'], 65.0)
        self.assertEqual(serializer_data['pass_percentage'], 65.0)

        # Create a test with custom pass mark 75.0%
        test_obj = Test.objects.create(
            course=self.course_nursing,
            course_unit=self.unit_nursing,
            lecturer=self.lecturer,
            title="Pass Mark 75 Test",
            duration_minutes=30,
            is_published=True,
            pass_mark=75.0,
            year_of_study=2,
            semester=1
        )
        self.assertEqual(test_obj.pass_mark, 75.0)
        self.assertEqual(test_obj.pass_percentage, 75.0)

        # Scorecard preview for test
        t_view = TestViewSet.as_view({'get': 'preview_scorecard'})
        t_req = self.factory.get(f'/api/tests/{test_obj.id}/preview_scorecard/')
        force_authenticate(t_req, user=self.lecturer)
        t_res = t_view(t_req, pk=test_obj.id)
        self.assertEqual(t_res.status_code, 200)
        self.assertEqual(t_res.data['pass_mark'], 75.0)
        self.assertEqual(t_res.data['pass_percentage'], 75.0)

        # Create test attempt
        TestAttempt.objects.filter(student=self.student, test=test_obj).delete()
        t_attempt = TestAttempt.objects.create(
            student=self.student,
            test=test_obj,
            score=70.0,
            passed=False,
            completed_at=timezone.now()
        )
        t_serializer_data = TestAttemptSerializer(t_attempt).data
        self.assertEqual(t_serializer_data['pass_mark'], 75.0)
        self.assertEqual(t_serializer_data['pass_percentage'], 75.0)

    def test_03_dean_approval_and_scope_enforcement(self):
        """Respective Dean can approve published exams; Deans of unrelated faculties are denied (403); Deans cannot approve drafts (400)."""
        exam = Exam.objects.create(
            course=self.course_nursing,
            course_unit=self.unit_nursing,
            lecturer=self.lecturer,
            title="Dean Approval Workflow Exam",
            duration_minutes=60,
            is_active=False,
            is_published=False, # Draft state
            is_approved_by_dean=False,
            review_status='draft',
            year_of_study=2,
            semester=1
        )

        view = ExamViewSet.as_view({'post': 'approve_exam'})

        # 1. Respective Dean tries to approve draft exam -> Rejected with 400
        req1 = self.factory.post(f'/api/exams/{exam.id}/approve_exam/', {'is_approved_by_dean': True})
        force_authenticate(req1, user=self.dean_health)
        res1 = view(req1, pk=exam.id)
        self.assertEqual(res1.status_code, 400)
        self.assertIn('Cannot approve a draft examination', res1.data['detail'])

        # 2. Lecturer publishes exam for Dean review
        exam.is_published = True
        exam.is_active = True
        exam.review_status = 'pending_approval'
        exam.save()

        # 3. Dean of unrelated faculty (Faculty of Tech) attempts to approve Health Sciences exam -> Denied 403
        req2 = self.factory.post(f'/api/exams/{exam.id}/approve_exam/', {'is_approved_by_dean': True})
        force_authenticate(req2, user=self.dean_tech)
        res2 = view(req2, pk=exam.id)
        self.assertEqual(res2.status_code, 403)
        self.assertIn('Permission Denied', res2.data['detail'])

        # 4. Respective Dean (Faculty of Health) approves the published exam -> Success 200
        req3 = self.factory.post(f'/api/exams/{exam.id}/approve_exam/', {'is_approved_by_dean': True})
        force_authenticate(req3, user=self.dean_health)
        res3 = view(req3, pk=exam.id)
        self.assertEqual(res3.status_code, 200)
        self.assertTrue(res3.data['is_approved_by_dean'])
        self.assertEqual(res3.data['review_status'], 'approved')

        exam.refresh_from_db()
        self.assertTrue(exam.is_approved_by_dean)
        self.assertEqual(exam.approved_by, self.dean_health)

        # 5. Dean sends back exam for revision with comments
        send_back_view = ExamViewSet.as_view({'post': 'send_back_exam'})
        req4 = self.factory.post(f'/api/exams/{exam.id}/send_back_exam/', {'comments': 'Please revise section B marks distribution.'})
        force_authenticate(req4, user=self.dean_health)
        res4 = send_back_view(req4, pk=exam.id)
        self.assertEqual(res4.status_code, 200)

        exam.refresh_from_db()
        self.assertFalse(exam.is_approved_by_dean)
        self.assertEqual(exam.review_status, 'needs_revision')
        self.assertEqual(exam.dean_review_comments, 'Please revise section B marks distribution.')
        self.assertFalse(exam.is_published)

    def test_04_admin_and_platform_coordinator_bypass(self):
        """Admin and Platform Coordinator can bypass draft mode and approve exams across any faculty."""
        draft_exam = Exam.objects.create(
            course=self.course_cs, # Faculty of Tech
            course_unit=self.unit_cs,
            lecturer=self.lecturer,
            title="Admin Bypass Draft Exam",
            duration_minutes=60,
            is_active=False,
            is_published=False, # Draft
            is_approved_by_dean=False,
            review_status='draft',
            year_of_study=2,
            semester=1
        )

        view = ExamViewSet.as_view({'post': 'approve_exam'})

        # Platform Coordinator bypasses draft mode and approves directly
        req_coord = self.factory.post(f'/api/exams/{draft_exam.id}/approve_exam/', {'is_approved_by_dean': True})
        force_authenticate(req_coord, user=self.coordinator)
        res_coord = view(req_coord, pk=draft_exam.id)
        self.assertEqual(res_coord.status_code, 200)
        self.assertTrue(res_coord.data['is_approved_by_dean'])
        self.assertEqual(res_coord.data['review_status'], 'approved')

        draft_exam.refresh_from_db()
        self.assertTrue(draft_exam.is_approved_by_dean)
        self.assertEqual(draft_exam.approved_by, self.coordinator)
        self.assertTrue(draft_exam.is_published)

    def test_05_students_blocked_from_unapproved_exams(self):
        """Students cannot attempt any examination that has not been approved by Dean or bypassed by Admin/Coordinator."""
        unapproved_exam = Exam.objects.create(
            course=self.course_nursing,
            course_unit=self.unit_nursing,
            lecturer=self.lecturer,
            title="Unapproved Exam Attempt Guard",
            duration_minutes=60,
            is_active=True,
            is_published=True,
            is_approved_by_dean=False,
            review_status='pending_approval',
            year_of_study=2,
            semester=1
        )
        Question.objects.create(exam=unapproved_exam, section='A', question_text='Unapproved Q', points=5)

        # Temporary Clearance or 100% tuition for student
        self.student.tuition_paid_percentage = 100.0
        self.student.save()
        ExamAttempt.objects.filter(student=self.student, exam=unapproved_exam).delete()

        view = ExamViewSet.as_view({'post': 'start_attempt'})
        req = self.factory.post(f'/api/exams/{unapproved_exam.id}/start_attempt/')
        force_authenticate(req, user=self.student)
        res = view(req, pk=unapproved_exam.id)
        self.assertEqual(res.status_code, 400)
        self.assertIn('pending approval from the Faculty Dean', res.data['detail'])

        # Now approve it
        unapproved_exam.is_approved_by_dean = True
        unapproved_exam.review_status = 'approved'
        unapproved_exam.save()

        # Attempt should now succeed
        req2 = self.factory.post(f'/api/exams/{unapproved_exam.id}/start_attempt/')
        force_authenticate(req2, user=self.student)
        res2 = view(req2, pk=unapproved_exam.id)
        self.assertIn(res2.status_code, [200, 201])
        self.assertEqual(res2.data['exam'], unapproved_exam.id)

    def test_06_exam_pass_mark_setting_editing_and_txt_import(self):
        """Exams have pass marks that default to 50%, can be set/changed by authorized users, and parsed from TXT papers."""
        from ciu_portal.serializers import ExamSerializer

        # 1. Default pass mark is 50.0% when not provided
        default_exam = Exam.objects.create(
            course=self.course_nursing,
            course_unit=self.unit_nursing,
            lecturer=self.lecturer,
            title="Default Pass Mark Exam",
            duration_minutes=60,
            year_of_study=2,
            semester=1
        )
        self.assertEqual(default_exam.pass_mark, 50.0)
        self.assertEqual(default_exam.pass_percentage, 50.0)

        # 2. Serializer validation rejects invalid pass marks (< 0 or > 100)
        ser_invalid_low = ExamSerializer(data={
            'course': self.course_nursing.id,
            'course_unit': self.unit_nursing.id,
            'title': 'Invalid Low Pass Mark',
            'pass_mark': -10.0
        })
        self.assertFalse(ser_invalid_low.is_valid())
        self.assertIn('pass_mark', ser_invalid_low.errors)

        ser_invalid_high = ExamSerializer(data={
            'course': self.course_nursing.id,
            'course_unit': self.unit_nursing.id,
            'title': 'Invalid High Pass Mark',
            'pass_mark': 105.0
        })
        self.assertFalse(ser_invalid_high.is_valid())
        self.assertIn('pass_mark', ser_invalid_high.errors)

        # 3. Authorized lecturer updates pass mark via save_paper_config
        save_cfg_view = ExamViewSet.as_view({'post': 'save_paper_config'})
        req_cfg = self.factory.post(f'/api/exams/{default_exam.id}/save_paper_config/', {
            'pass_mark': 60.0,
            'instructions': 'Official exam instructions'
        })
        force_authenticate(req_cfg, user=self.lecturer)
        res_cfg = save_cfg_view(req_cfg, pk=default_exam.id)
        self.assertEqual(res_cfg.status_code, 200)
        default_exam.refresh_from_db()
        self.assertEqual(default_exam.pass_mark, 60.0)
        self.assertEqual(default_exam.pass_percentage, 60.0)

        # 4. Scorecard preview reflects updated pass mark
        prev_view = ExamViewSet.as_view({'get': 'preview_scorecard'})
        req_prev = self.factory.get(f'/api/exams/{default_exam.id}/preview_scorecard/')
        force_authenticate(req_prev, user=self.lecturer)
        res_prev = prev_view(req_prev, pk=default_exam.id)
        self.assertEqual(res_prev.status_code, 200)
        self.assertEqual(res_prev.data['pass_mark'], 60.0)

        # 5. TXT Paper with PASS MARK: 70% header is properly parsed and created
        sample_txt = (
            "================================================================================\n"
            "CLARKE INTERNATIONAL UNIVERSITY (CIU)\n"
            "OFFICIAL EXAMINATION QUESTION PAPER UPLOAD TEMPLATE (.TXT)\n"
            "================================================================================\n"
            "PASS MARK: 70%\n"
            "INSTRUCTIONS:\n"
            "1. Attempt ALL questions.\n"
            "================================================================================\n"
            "SECTION A: MULTIPLE CHOICE QUESTIONS (20 MARKS)\n"
            "Q1. [TYPE: mcq] [MARKS: 20] What is the primary indicator of perfusion?\n"
            "A. Blood Pressure\n"
            "B. Heart Rate\n"
            "C. Capillary Refill\n"
            "D. Urine Output\n"
            "ANSWER: C\n"
        )
        txt_view = ExamViewSet.as_view({'post': 'create_from_txt'})
        req_txt = self.factory.post('/api/exams/create_from_txt/', {
            'content': sample_txt,
            'title': 'Parsed Pass Mark TXT Exam',
            'course_id': self.course_nursing.id,
            'course_unit_id': self.unit_nursing.id,
            'duration_minutes': 60,
            'is_approved_by_dean': True
        })
        force_authenticate(req_txt, user=self.admin)
        res_txt = txt_view(req_txt)
        self.assertIn(res_txt.status_code, [200, 201])
        created_exam_id = res_txt.data['exam']['id']
        txt_exam = Exam.objects.get(id=created_exam_id)
        self.assertEqual(txt_exam.pass_mark, 70.0)
        self.assertEqual(txt_exam.pass_percentage, 70.0)

        # 6. TXT Export contains Pass Mark line
        export_view = ExamViewSet.as_view({'get': 'export_txt'})
        req_exp = self.factory.get(f'/api/exams/{txt_exam.id}/export_txt/')
        force_authenticate(req_exp, user=self.admin)
        res_exp = export_view(req_exp, pk=txt_exam.id)
        self.assertEqual(res_exp.status_code, 200)
        self.assertIn("Pass Mark: 70.0%", res_exp.content.decode('utf-8'))

if __name__ == '__main__':
    unittest.main()
