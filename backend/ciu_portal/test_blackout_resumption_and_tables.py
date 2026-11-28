import json
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework import status
from ciu_portal.models import (
    User, Faculty, Course, Exam, ExamAttempt, Question,
    Test, TestAttempt, TestQuestion, ClearanceGateSetting
)

class BlackoutResumptionAndTableTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.faculty = Faculty.objects.create(name="Faculty of Science & Technology", code="FST")
        self.course = Course.objects.create(
            name="Computer Science",
            code="CS101",
            faculty=self.faculty
        )
        self.student = User.objects.create_user(
            username="student_resumption",
            email="resumption@ciu.ac.ug",
            password="testpassword123",
            role="student",
            must_change_password=False,
            tuition_paid_percentage=100.0,
            faculty=self.faculty
        )
        self.lecturer = User.objects.create_user(
            username="lecturer_grader",
            email="lecturer@ciu.ac.ug",
            password="testpassword123",
            role="lecturer",
            must_change_password=False,
            faculty=self.faculty
        )
        self.lecturer.assigned_courses.add(self.course)

        # Disable gates for universal testing
        gate_setting = ClearanceGateSetting.get_settings()
        gate_setting.is_test_50_gate_enabled = False
        gate_setting.is_exam_100_gate_enabled = False
        gate_setting.save()

        # Create published exam
        self.exam = Exam.objects.create(
            title="Database Systems Final Exam",
            course=self.course,
            lecturer=self.lecturer,
            duration_minutes=60,
            is_published=True,
            is_active=True,
            is_approved_by_dean=True,
            pass_mark=50.0
        )
        self.q1 = Question.objects.create(
            exam=self.exam,
            question_type="structured",
            question_text="Design the normalization schema up to BCNF.",
            points=10.0,
            section="A"
        )
        self.q2 = Question.objects.create(
            exam=self.exam,
            question_type="mcq",
            question_text="Which of the following is a primary key constraint?",
            option_a="Unique and Not Null",
            option_b="Nullable",
            option_c="Foreign key",
            option_d="Check only",
            correct_option="A",
            points=2.0,
            section="A"
        )

        # Create test
        self.test_obj = Test.objects.create(
            title="Database Quiz 1",
            course=self.course,
            lecturer=self.lecturer,
            duration_minutes=30,
            is_published=True,
            pass_percentage=50.0,
            allowed_attempts=2
        )
        self.tq1 = TestQuestion.objects.create(
            test=self.test_obj,
            question_type="mcq",
            question_text="SQL stands for?",
            option_a="Structured Query Language",
            option_b="Simple Query Language",
            correct_answer="A",
            points=5.0
        )

    def test_exam_attempt_resumed_within_duration_after_blackout(self):
        """Student starts exam, saves progress, experiences blackout, and resumes within duration."""
        self.client.force_authenticate(user=self.student)
        
        # 1. Launch exam attempt
        res1 = self.client.post(f"/api/exams/{self.exam.id}/start_attempt/")
        self.assertEqual(res1.status_code, status.HTTP_201_CREATED)
        attempt_id = res1.data["id"]

        # 2. Save progress with attached table and written text
        table_payload = {
            "headers": ["Student ID", "Course", "Grade"],
            "rows": [["S001", "CS101", "A"], ["S002", "CS101", "B+"]]
        }
        res_save = self.client.post(f"/api/attempts/{attempt_id}/save-progress/", {
            "answers": {
                str(self.q1.id): {
                    "text": "Normalization steps completed as detailed in attached table.",
                    "table_data": table_payload
                },
                str(self.q2.id): "A"
            },
            "tab_switches": 1
        }, format="json")
        self.assertEqual(res_save.status_code, status.HTTP_200_OK)

        # 3. Simulate power blackout / browser close and reconnect after 15 minutes (well within 60 min duration)
        res_resume = self.client.post(f"/api/exams/{self.exam.id}/start_attempt/")
        self.assertEqual(res_resume.status_code, status.HTTP_200_OK)
        self.assertEqual(res_resume.data["id"], attempt_id)
        
        # Verify previous progress was preserved
        saved_answers = res_resume.data.get("answers", {})
        self.assertIn(str(self.q1.id), saved_answers)
        self.assertIn(str(self.q2.id), saved_answers)
        self.assertEqual(saved_answers[str(self.q1.id)]["table_data"]["headers"], ["Student ID", "Course", "Grade"])
        self.assertEqual(saved_answers[str(self.q2.id)], "A")

    def test_exam_attempt_expired_after_grace_period_auto_finalized(self):
        """Student started exam, suffered prolonged blackout exceeding duration + grace, auto-finalizes."""
        self.client.force_authenticate(user=self.student)
        
        # 1. Create an attempt started 70 minutes ago (duration is 60 min + 3 min grace = 63 min cutoff)
        past_time = timezone.now() - timezone.timedelta(minutes=70)
        attempt = ExamAttempt.objects.create(
            student=self.student,
            exam=self.exam,
            answers={
                str(self.q1.id): {
                    "text": "Answer before blackout",
                    "table_data": {"headers": ["Col1"], "rows": [["Val1"]]}
                },
                str(self.q2.id): "A"
            }
        )
        # Update started_at directly in DB to bypass auto_now_add
        ExamAttempt.objects.filter(id=attempt.id).update(started_at=past_time)

        # 2. Student comes back and tries to start/resume
        res = self.client.post(f"/api/exams/{self.exam.id}/start_attempt/")
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("expired", res.data["detail"].lower())

        # Verify attempt was auto-finalized by system and answers were preserved
        attempt.refresh_from_db()
        self.assertIsNotNone(attempt.completed_at)
        self.assertEqual(attempt.submission_type, "system")
        self.assertIn(str(self.q1.id), attempt.answers)

    def test_test_attempt_resumed_within_duration_after_blackout(self):
        """Test attempt is resumed within duration after disconnect."""
        self.client.force_authenticate(user=self.student)
        
        res1 = self.client.post(f"/api/tests/{self.test_obj.id}/start_attempt/")
        self.assertEqual(res1.status_code, status.HTTP_201_CREATED)
        attempt_id = res1.data["id"]

        # Save progress
        res_save = self.client.post(f"/api/test-attempts/{attempt_id}/save-progress/", {
            "answers": {str(self.tq1.id): "A"},
            "tab_switches": 0
        }, format="json")
        self.assertEqual(res_save.status_code, status.HTTP_200_OK)

        # Reconnect
        res_resume = self.client.post(f"/api/tests/{self.test_obj.id}/start_attempt/")
        self.assertEqual(res_resume.status_code, status.HTTP_200_OK)
        self.assertEqual(res_resume.data["id"], attempt_id)
        self.assertEqual(res_resume.data["answers"][str(self.tq1.id)], "A")

    def test_only_system_admin_can_toggle_tuition_gate_switches(self):
        """Only system admins can toggle tuition gate switches; other roles receive 403 Forbidden."""
        # 1. Student attempts toggle -> 403
        self.client.force_authenticate(user=self.student)
        res_stud = self.client.post("/api/clearance-gate-settings/toggle_50_test_gate/")
        self.assertEqual(res_stud.status_code, status.HTTP_403_FORBIDDEN)

        # 2. Lecturer attempts toggle -> 403
        self.client.force_authenticate(user=self.lecturer)
        res_lect = self.client.post("/api/clearance-gate-settings/toggle_100_exam_gate/")
        self.assertEqual(res_lect.status_code, status.HTTP_403_FORBIDDEN)

        # 3. System Admin attempts toggle -> 200 OK
        admin_user = User.objects.create_user(
            username="admin_sys",
            email="admin@ciu.ac.ug",
            password="testpassword123",
            role="admin",
            must_change_password=False
        )
        self.client.force_authenticate(user=admin_user)
        res_admin = self.client.post("/api/clearance-gate-settings/toggle_50_test_gate/", {
            "is_test_50_gate_enabled": True
        })
        self.assertEqual(res_admin.status_code, status.HTTP_200_OK)
        self.assertTrue(res_admin.data["is_test_50_gate_enabled"])

    def test_admin_allow_reattempt_after_false_submission_while_active(self):
        """System admin allows a student to reattempt an assessment after a false submission while active."""
        # 1. Student starts exam and submits answers
        self.client.force_authenticate(user=self.student)
        res_start = self.client.post(f"/api/exams/{self.exam.id}/start_attempt/")
        self.assertEqual(res_start.status_code, status.HTTP_201_CREATED)
        attempt_id = res_start.data["id"]

        # Student saves work
        self.client.post(f"/api/attempts/{attempt_id}/save-progress/", {
            "answers": {str(self.q1.id): {"text": "BCNF decomposition: R1(A,B), R2(B,C)"}},
            "tab_switches": 1
        }, format="json")

        # Accidental / false submission
        res_submit = self.client.post(f"/api/attempts/{attempt_id}/submit/", {
            "answers": {str(self.q1.id): {"text": "BCNF decomposition: R1(A,B), R2(B,C)"}},
            "submission_type": "security logs",
            "auto_submitted_reason": "Security Lockdown: Tab switch trigger",
            "tab_switches": 3
        }, format="json")
        self.assertEqual(res_submit.status_code, status.HTTP_200_OK)

        attempt = ExamAttempt.objects.get(id=attempt_id)
        self.assertIsNotNone(attempt.completed_at)
        self.assertEqual(attempt.tab_switches_count, 3)

        # 2. Non-admin (lecturer or student) tries to allow reattempt -> 403 Forbidden
        self.client.force_authenticate(user=self.lecturer)
        res_lect = self.client.post(f"/api/attempts/{attempt_id}/allow-reattempt/")
        self.assertEqual(res_lect.status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(user=self.student)
        res_stud = self.client.post(f"/api/attempts/{attempt_id}/allow-reattempt/")
        self.assertEqual(res_stud.status_code, status.HTTP_403_FORBIDDEN)

        # 3. System Admin allows reattempt while assessment is active -> 200 OK
        admin_user = User.objects.create_user(
            username="admin_reattempt_boss",
            email="boss@ciu.ac.ug",
            password="testpassword123",
            role="admin",
            must_change_password=False
        )
        self.client.force_authenticate(user=admin_user)
        res_allow = self.client.post(f"/api/attempts/{attempt_id}/allow-reattempt/", {
            "additional_minutes": 10,
            "reset_answers": False
        }, format="json")
        self.assertEqual(res_allow.status_code, status.HTTP_200_OK)

        attempt.refresh_from_db()
        self.assertIsNone(attempt.completed_at)
        self.assertIsNone(attempt.auto_submitted_reason)
        self.assertEqual(attempt.tab_switches_count, 0)
        self.assertIn(str(self.q1.id), attempt.answers)

        # 4. Student can now seamlessly resume the exam with progress preserved
        self.client.force_authenticate(user=self.student)
        res_resume = self.client.post(f"/api/exams/{self.exam.id}/start_attempt/")
        self.assertEqual(res_resume.status_code, status.HTTP_200_OK)
        self.assertEqual(res_resume.data["id"], attempt_id)
        self.assertIn("BCNF decomposition", str(res_resume.data["answers"]))

    def test_admin_allow_reattempt_blocked_when_assessment_expired_unless_force(self):
        """Allow reattempt is rejected if assessment timetable has passed, unless admin force overrides."""
        self.client.force_authenticate(user=self.student)
        res_start = self.client.post(f"/api/exams/{self.exam.id}/start_attempt/")
        attempt_id = res_start.data["id"]

        # Submit attempt
        self.client.post(f"/api/attempts/{attempt_id}/submit/", {
            "submission_type": "manual",
            "is_manual_click": True
        }, format="json")

        # Expire the exam due date
        past_time = timezone.now() - timezone.timedelta(hours=2)
        Exam.objects.filter(id=self.exam.id).update(due_date=past_time)

        admin_user = User.objects.create_user(
            username="admin_time_checker",
            email="checker@ciu.ac.ug",
            password="testpassword123",
            role="admin",
            must_change_password=False
        )
        self.client.force_authenticate(user=admin_user)

        # Without force -> 400 Bad Request (expired)
        res_fail = self.client.post(f"/api/attempts/{attempt_id}/allow-reattempt/", {"force": False}, format="json")
        self.assertEqual(res_fail.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Assessment time is no longer active", res_fail.data["detail"])

        # With force -> 200 OK
        res_force = self.client.post(f"/api/attempts/{attempt_id}/allow-reattempt/", {"force": True}, format="json")
        self.assertEqual(res_force.status_code, status.HTTP_200_OK)

        attempt = ExamAttempt.objects.get(id=attempt_id)
        self.assertIsNone(attempt.completed_at)

    def test_admin_allow_reattempt_test_false_submission(self):
        """System admin allows a student to reattempt a test after a false submission."""
        self.client.force_authenticate(user=self.student)
        res_start = self.client.post(f"/api/tests/{self.test_obj.id}/start_attempt/")
        attempt_id = res_start.data["id"]

        # Save answer and submit
        self.client.post(f"/api/test-attempts/{attempt_id}/save-progress/", {
            "answers": {str(self.tq1.id): "A"}
        }, format="json")
        self.client.post(f"/api/test-attempts/{attempt_id}/submit/", {
            "answers": {str(self.tq1.id): "A"},
            "submission_type": "security logs",
            "auto_submitted_reason": "Lockdown trigger"
        }, format="json")

        admin_user = User.objects.create_user(
            username="admin_test_supervisor",
            email="testboss@ciu.ac.ug",
            password="testpassword123",
            role="admin",
            must_change_password=False
        )
        self.client.force_authenticate(user=admin_user)
        res_allow = self.client.post(f"/api/test-attempts/{attempt_id}/allow-reattempt/")
        self.assertEqual(res_allow.status_code, status.HTTP_200_OK)

        attempt = TestAttempt.objects.get(id=attempt_id)
        self.assertIsNone(attempt.completed_at)
        self.assertEqual(attempt.tab_switches_count, 0)
