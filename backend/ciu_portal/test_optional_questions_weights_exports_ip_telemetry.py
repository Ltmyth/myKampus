import io
from datetime import timedelta
import openpyxl
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework import status
from ciu_portal.models import (
    User, Faculty, Course, Exam, ExamAttempt, Question,
    SystemLog, ProctorSnapshot, ClearanceGateSetting
)


class OptionalQuestionsWeightsExportsIpTelemetryTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.faculty = Faculty.objects.create(name="Faculty of Business", code="FOB")
        self.course = Course.objects.create(
            name="Accounting & Finance",
            code="ACC201",
            faculty=self.faculty
        )
        self.lecturer = User.objects.create_user(
            username="lec_weights",
            email="lec_weights@ciu.ac.ug",
            password="testpassword123",
            role="lecturer",
            must_change_password=False,
            faculty=self.faculty,
            first_name="Prof.",
            last_name="Marker"
        )
        self.lecturer.assigned_courses.add(self.course)

        self.student = User.objects.create_user(
            username="stu_weights",
            email="stu_weights@ciu.ac.ug",
            password="testpassword123",
            role="student",
            reg_number="CIU/ACC/2026/007",
            must_change_password=False,
            tuition_paid_percentage=100.0,
            faculty=self.faculty,
            first_name="Alex",
            last_name="Scholar"
        )
        self.student.assigned_courses.add(self.course)

        gate = ClearanceGateSetting.get_settings()
        gate.is_test_50_gate_enabled = False
        gate.is_exam_100_gate_enabled = False
        gate.save()

    def test_01_optional_question_exclusion_prevents_over_100_percent_and_calculates_max_score_and_weights(self):
        """
        Exam marked out of max_score=60, contributing exam_weight_percentage=60% (40% coursework), pass_mark=50%.
        Section A: 20 pts MCQ.
        Section B: 4 optional essays x 20 pts = 80 pts listed (students must answer 2 -> 40 pts).
        If student attempts ALL 4 essays, lecturer selects the 2 counted questions (excluding the 2 extras)
        so student scores 48/60 = 80.0% (NOT 88/60 = 146.67%!), and exam contribution = 80% * 60% = 48.0%.
        """
        exam = Exam.objects.create(
            title="Financial Accounting Final",
            course=self.course,
            lecturer=self.lecturer,
            duration_minutes=120,
            pass_mark=50.0,
            max_score=60.0,
            exam_weight_percentage=60.0,
            is_published=True,
            is_active=True,
            is_approved_by_dean=True,
        )
        self.assertEqual(exam.coursework_weight_percentage, 40.0)

        q_mcq = Question.objects.create(
            exam=exam, section="A", question_type="mcq", question_text="Balance sheet equation?",
            option_a="A = L + E", option_b="A = L - E", correct_option="A", points=20.0
        )
        q_b1 = Question.objects.create(exam=exam, section="B", question_type="structured", question_text="Optional B1", points=20.0)
        q_b2 = Question.objects.create(exam=exam, section="B", question_type="structured", question_text="Optional B2", points=20.0)
        q_b3 = Question.objects.create(exam=exam, section="B", question_type="structured", question_text="Optional B3", points=20.0)
        q_b4 = Question.objects.create(exam=exam, section="B", question_type="structured", question_text="Optional B4", points=20.0)

        self.client.force_authenticate(user=self.student)
        att_id = self.client.post(f"/api/exams/{exam.id}/start_attempt/").data["id"]
        self.client.post(f"/api/attempts/{att_id}/submit/", {
            "answers": {
                str(q_mcq.id): "A",
                str(q_b1.id): {"text": "Answer B1"},
                str(q_b2.id): {"text": "Answer B2"},
                str(q_b3.id): {"text": "Extra Answer B3"},
                str(q_b4.id): {"text": "Extra Answer B4"},
            },
            "is_manual_click": True,
            "submission_type": "manual"
        }, format="json")

        # Lecturer grades all 4 essays but EXCLUDES B3 and B4 as optional extras
        self.client.force_authenticate(user=self.lecturer)
        res = self.client.post(f"/api/attempts/{att_id}/grade_structured/", {
            "grades": {
                str(q_mcq.id): {"points_awarded": 20.0, "max_points": 20.0, "include_in_total": True},
                str(q_b1.id): {"points_awarded": 15.0, "max_points": 20.0, "include_in_total": True},
                str(q_b2.id): {"points_awarded": 13.0, "max_points": 20.0, "include_in_total": True},
                str(q_b3.id): {"points_awarded": 18.0, "max_points": 20.0, "include_in_total": False},
                str(q_b4.id): {"points_awarded": 17.0, "max_points": 20.0, "include_in_total": False},
            },
            "feedback": "Best two Section B answers considered per rubric."
        }, format="json")

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        # Counted points = 20 + 15 + 13 = 48.0 out of max_score 60.0 -> 80.0%
        self.assertEqual(res.data["earned_points"], 48.0)
        self.assertEqual(res.data["effective_max_score"], 60.0)
        self.assertEqual(res.data["percentage_score"], 80.0)
        self.assertEqual(res.data["score"], 80.0)
        self.assertEqual(res.data["exam_weight_percentage"], 60.0)
        self.assertEqual(res.data["coursework_weight_percentage"], 40.0)
        # 80.0% * 60% = 48.0% weighted contribution
        self.assertEqual(res.data["weighted_contribution"], 48.0)
        self.assertEqual(set(res.data["excluded_question_ids"]), {q_b3.id, q_b4.id})
        self.assertTrue(res.data["passed"])

        # Export CSV & Excel and verify points, max_score, percentage, and weights are all included!
        csv_res = self.client.get(f"/api/exams/{exam.id}/export_csv/")
        self.assertEqual(csv_res.status_code, status.HTTP_200_OK)
        csv_text = csv_res.content.decode("utf-8")
        self.assertIn("Points Scored (Considered)", csv_text)
        self.assertIn("Exam Max Score (Out Of)", csv_text)
        self.assertIn("Percentage Score (%)", csv_text)
        self.assertIn("Weighted Exam Contribution (%)", csv_text)
        self.assertIn("48.0,60.0,100.0,2,80.0,60.0,40.0,48.0", csv_text)

        xlsx_res = self.client.get(f"/api/exams/{exam.id}/export_excel/")
        self.assertEqual(xlsx_res.status_code, status.HTTP_200_OK)
        self.assertIn("spreadsheetml.sheet", xlsx_res["Content-Type"])
        wb = openpyxl.load_workbook(io.BytesIO(xlsx_res.content))
        ws = wb.active
        headers = [cell.value for cell in ws[1]]
        row2 = [cell.value for cell in ws[2]]
        self.assertIn("Points Scored (Considered)", headers)
        self.assertIn("Weighted Exam Contribution (%)", headers)
        self.assertEqual(row2[headers.index("Points Scored (Considered)")], 48.0)
        self.assertEqual(row2[headers.index("Exam Max Score (Out Of)")], 60.0)
        self.assertEqual(row2[headers.index("Percentage Score (%)")], 80.0)
        self.assertEqual(row2[headers.index("Weighted Exam Contribution (%)")], 48.0)

        # Filtered bulk export on /api/attempts/export_excel/ also succeeds
        bulk_xlsx = self.client.get("/api/attempts/export_excel/")
        self.assertEqual(bulk_xlsx.status_code, status.HTTP_200_OK)
        self.assertIn("spreadsheetml.sheet", bulk_xlsx["Content-Type"])

    def test_02_non_destructive_progress_merge_inactivity_network_telemetry_and_real_client_ip(self):
        """
        Verifies:
        1) Saving partial text update never wipes previously saved table_data/graph_image or answers.
        2) Network loss, reconnection, and inactivity telemetry events are logged to SystemLog.
        3) Real proxied client IP (X-Forwarded-For) and accurate EAT timestamps are captured on
           SystemLog, ProctorSnapshot, and attempt camera_events with zero hardcoded IPs.
        """
        exam = Exam.objects.create(
            title="Audit & Assurance Exam",
            course=self.course,
            lecturer=self.lecturer,
            duration_minutes=90,
            pass_mark=50.0,
            max_score=50.0,
            exam_weight_percentage=70.0,
            is_published=True,
            is_active=True,
            is_approved_by_dean=True,
        )
        q1 = Question.objects.create(exam=exam, section="A", question_type="structured", question_text="Prepare audit schedule.", points=25.0)
        q2 = Question.objects.create(exam=exam, section="A", question_type="structured", question_text="Assess risk.", points=25.0)

        self.client.force_authenticate(user=self.student)
        proxy_headers = {"HTTP_X_FORWARDED_FOR": "41.210.145.88, 10.0.0.1"}

        start_res = self.client.post(f"/api/exams/{exam.id}/start_attempt/", **proxy_headers)
        self.assertEqual(start_res.status_code, status.HTTP_201_CREATED)
        att_id = start_res.data["id"]

        # Save initial answer with text + table_data on q1
        res1 = self.client.post(f"/api/attempts/{att_id}/save-progress/", {
            "answers": {
                str(q1.id): {
                    "text": "Initial schedule explanation.",
                    "table_data": {"headers": ["Item", "Amount"], "rows": [["Cash", "5000"]]}
                }
            }
        }, format="json", **proxy_headers)
        self.assertEqual(res1.status_code, status.HTTP_200_OK)

        # Simulate network retry sending partial payload (empty text for q1 + new answer for q2) + buffered telemetry
        res2 = self.client.post(f"/api/attempts/{att_id}/save-progress/", {
            "answers": {
                str(q1.id): {"text": ""},
                str(q2.id): {"text": "Risk assessment complete."}
            },
            "telemetry_events": [
                {
                    "event_type": "NETWORK_LOST",
                    "client_timestamp": timezone.now().isoformat(),
                    "answered_count": 2,
                    "details": "Connection dropped briefly"
                },
                {
                    "event_type": "NETWORK_RESTORED",
                    "client_timestamp": timezone.now().isoformat(),
                    "offline_duration_seconds": 18,
                    "answered_count": 2,
                    "details": "Connection restored"
                },
                {
                    "event_type": "INACTIVITY_DETECTED",
                    "client_timestamp": timezone.now().isoformat(),
                    "idle_seconds": 135,
                    "answered_count": 2,
                    "details": "Candidate idle"
                }
            ]
        }, format="json", **proxy_headers)
        self.assertEqual(res2.status_code, status.HTTP_200_OK)

        # Verify ZERO data loss: q1 text and table_data are BOTH preserved alongside q2!
        att = ExamAttempt.objects.get(id=att_id)
        self.assertEqual(att.answers[str(q1.id)]["text"], "Initial schedule explanation.")
        self.assertEqual(att.answers[str(q1.id)]["table_data"]["headers"], ["Item", "Amount"])
        self.assertEqual(att.answers[str(q2.id)]["text"], "Risk assessment complete.")

        # Verify network loss & inactivity events were recorded in SystemLog with real client IP 41.210.145.88
        net_lost = SystemLog.objects.filter(user=self.student, action="EXAM_NETWORK_LOST").first()
        net_restored = SystemLog.objects.filter(user=self.student, action="EXAM_NETWORK_RESTORED").first()
        inactivity = SystemLog.objects.filter(user=self.student, action="EXAM_INACTIVITY_DETECTED").first()
        self.assertIsNotNone(net_lost)
        self.assertIsNotNone(net_restored)
        self.assertIsNotNone(inactivity)
        self.assertEqual(net_lost.ip_address, "41.210.145.88")
        self.assertEqual(net_restored.ip_address, "41.210.145.88")
        self.assertEqual(inactivity.ip_address, "41.210.145.88")

        # Verify ProctorSnapshot & camera_events capture real proxied client IP 41.210.145.88
        cam_res = self.client.post("/api/proctoring-monitor/log_camera_state/", {
            "exam_id": exam.id,
            "attempt_id": att_id,
            "camera_state": "camera_off",
            "is_camera_active": False,
            "is_mic_active": False,
            "details": "Camera disabled"
        }, format="json", **proxy_headers)
        self.assertEqual(cam_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(cam_res.data["ip_address"], "41.210.145.88")

        snap = ProctorSnapshot.objects.get(id=cam_res.data["snapshot_id"])
        self.assertEqual(snap.ip_address, "41.210.145.88")

        att.refresh_from_db()
        self.assertTrue(any(ev.get("ip_address") == "41.210.145.88" for ev in att.camera_events))

    def test_03_lecturer_can_update_max_score_on_approved_ended_exam_without_changing_dates_and_regrade_past_submissions(self):
        """
        Verifies:
        1) Lecturer can update max_score, exam_weight_percentage, and pass_mark on an ALREADY
           Dean-approved AND ENDED (past scheduled_start and due_date) exam WITHOUT altering
           scheduled_start, due_date, questions, or approval status — via BOTH:
           - POST /api/exams/{id}/update_scoring_settings/
           - PATCH /api/exams/{id}/ (scoring-only fields)
           - Inline exam_max_score / exam_weight_percentage during grade_structured review
        2) Existing past submissions are automatically recalculated with zero data loss
           (answers, structured_grades, feedback preserved).
        3) During grading review of a legacy past submission where the student attempted all
           optional Section B questions (initially scoring >100% against max_score=60),
           lecturer can exclude extra optional questions so score drops cleanly to 48/60 = 80.0%.
        """
        past_start = timezone.now() - timedelta(days=5)
        past_due = past_start + timedelta(hours=2)

        exam = Exam.objects.create(
            title="Past Ended Corporate Finance Exam",
            course=self.course,
            lecturer=self.lecturer,
            duration_minutes=120,
            scheduled_start=past_start,
            due_date=past_due,
            pass_mark=50.0,
            max_score=None,  # Lecturer forgot to set max_score before exam ended!
            exam_weight_percentage=100.0,
            is_published=True,
            is_active=True,
            is_approved_by_dean=True,
        )

        q_mcq = Question.objects.create(
            exam=exam, section="A", question_type="mcq", question_text="NPV rule?",
            option_a="Accept if NPV > 0", option_b="Reject if NPV > 0", correct_option="A", points=20.0
        )
        q_b1 = Question.objects.create(exam=exam, section="B", question_type="structured", question_text="Optional B1", points=20.0)
        q_b2 = Question.objects.create(exam=exam, section="B", question_type="structured", question_text="Optional B2", points=20.0)
        q_b3 = Question.objects.create(exam=exam, section="B", question_type="structured", question_text="Optional B3", points=20.0)
        q_b4 = Question.objects.create(exam=exam, section="B", question_type="structured", question_text="Optional B4", points=20.0)

        # Create a legacy already-graded past submission where student answered all 4 optional B questions
        # and lecturer had graded all 4 without `include_in_total` flags (total points = 20+15+13+18+16 = 82)
        original_answers = {
            str(q_mcq.id): "A",
            str(q_b1.id): {"text": "Legacy B1 answer"},
            str(q_b2.id): {"text": "Legacy B2 answer"},
            str(q_b3.id): {"text": "Legacy B3 extra answer"},
            str(q_b4.id): {"text": "Legacy B4 extra answer"},
        }
        past_attempt = ExamAttempt.objects.create(
            exam=exam,
            student=self.student,
            is_graded=True,
            completed_at=past_start + timedelta(hours=1, minutes=45),
            answers=original_answers,
            structured_grades={
                str(q_mcq.id): {"points_awarded": 20.0, "max_points": 20.0, "is_auto": True},
                str(q_b1.id): {"points_awarded": 15.0, "max_points": 20.0, "comment": "Good B1"},
                str(q_b2.id): {"points_awarded": 13.0, "max_points": 20.0},
                str(q_b3.id): {"points_awarded": 18.0, "max_points": 20.0},
                str(q_b4.id): {"points_awarded": 16.0, "max_points": 20.0},
            },
            score=82.0,
            passed=True,
        )

        self.client.force_authenticate(user=self.lecturer)

        # 1) Dedicated endpoint: Lecturer updates max_score=60, exam_weight=60% on approved + ended exam
        upd_res = self.client.post(f"/api/exams/{exam.id}/update_scoring_settings/", {
            "max_score": 60.0,
            "exam_weight_percentage": 60.0,
            "pass_mark": 50.0,
        }, format="json")
        self.assertEqual(upd_res.status_code, status.HTTP_200_OK)
        self.assertEqual(upd_res.data["recalculated_attempts_count"], 1)

        exam.refresh_from_db()
        self.assertEqual(exam.max_score, 60.0)
        self.assertEqual(exam.exam_weight_percentage, 60.0)
        self.assertEqual(exam.coursework_weight_percentage, 40.0)
        # Verify dates & Dean approval remain 100% untouched!
        self.assertEqual(exam.scheduled_start, past_start)
        self.assertEqual(exam.due_date, past_due)
        self.assertTrue(exam.is_approved_by_dean)

        # Verify past attempt was automatically recalculated with ZERO data loss
        past_attempt.refresh_from_db()
        self.assertEqual(past_attempt.answers, original_answers)
        self.assertEqual(past_attempt.structured_grades[str(q_b1.id)]["comment"], "Good B1")
        # Before excluding extra optional questions: 82 / 60 = 136.67%
        self.assertEqual(past_attempt.score, 136.67)

        # 2) Standard PATCH on approved + ended exam with scoring-only fields also succeeds without date errors
        patch_res = self.client.patch(f"/api/exams/{exam.id}/", {
            "max_score": 50.0,
        }, format="json")
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)
        exam.refresh_from_db()
        self.assertEqual(exam.max_score, 50.0)
        self.assertEqual(exam.scheduled_start, past_start)
        self.assertEqual(exam.due_date, past_due)

        # 3) Grading review on past submission: lecturer restores max_score=60 inline AND excludes B3 & B4
        review_res = self.client.post(f"/api/attempts/{past_attempt.id}/grade_structured/", {
            "exam_max_score": 60.0,
            "exam_weight_percentage": 60.0,
            "grades": {
                str(q_mcq.id): {"points_awarded": 20.0, "max_points": 20.0, "include_in_total": True},
                str(q_b1.id): {"points_awarded": 15.0, "max_points": 20.0, "include_in_total": True},
                str(q_b2.id): {"points_awarded": 13.0, "max_points": 20.0, "include_in_total": True},
                str(q_b3.id): {"points_awarded": 18.0, "max_points": 20.0, "include_in_total": False},
                str(q_b4.id): {"points_awarded": 16.0, "max_points": 20.0, "include_in_total": False},
            },
            "feedback": "Reviewed past script: only 2 optional Section B answers counted (48/60 = 80%)."
        }, format="json")
        self.assertEqual(review_res.status_code, status.HTTP_200_OK)
        # Counted: 20 + 15 + 13 = 48.0 / 60.0 = 80.0% (no longer 136.67%!)
        self.assertEqual(review_res.data["earned_points"], 48.0)
        self.assertEqual(review_res.data["effective_max_score"], 60.0)
        self.assertEqual(review_res.data["percentage_score"], 80.0)
        self.assertEqual(review_res.data["score"], 80.0)
        self.assertEqual(review_res.data["weighted_contribution"], 48.0)
        self.assertEqual(set(review_res.data["excluded_question_ids"]), {q_b3.id, q_b4.id})
        self.assertTrue(review_res.data["passed"])

        # Double-check dates & student answers still untouched
        exam.refresh_from_db()
        past_attempt.refresh_from_db()
        self.assertEqual(exam.max_score, 60.0)
        self.assertEqual(exam.scheduled_start, past_start)
        self.assertEqual(exam.due_date, past_due)
        self.assertEqual(past_attempt.answers, original_answers)
        self.assertTrue(SystemLog.objects.filter(user=self.lecturer, action="EXAM_SCORING_SETTINGS_UPDATED").exists())
