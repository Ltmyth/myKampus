from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework import status
from ciu_portal.models import (
    User, Faculty, Course, Exam, ExamAttempt, Question,
    Test, TestAttempt, TestQuestion, ClearanceGateSetting
)


class GradingExamsTestsAndScorecardTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.faculty = Faculty.objects.create(name="Faculty of Health Sciences", code="FHS")
        self.course = Course.objects.create(
            name="Public Health",
            code="PH101",
            faculty=self.faculty
        )
        self.lecturer = User.objects.create_user(
            username="lecturer_grade",
            email="lec_grade@ciu.ac.ug",
            password="testpassword123",
            role="lecturer",
            must_change_password=False,
            faculty=self.faculty,
            first_name="Dr.",
            last_name="Examiner"
        )
        self.lecturer.assigned_courses.add(self.course)

        self.student = User.objects.create_user(
            username="student_grade",
            email="stu_grade@ciu.ac.ug",
            password="testpassword123",
            role="student",
            reg_number="CIU/PH/2026/001",
            must_change_password=False,
            tuition_paid_percentage=100.0,
            faculty=self.faculty,
            first_name="Jane",
            last_name="Candidate"
        )
        self.student.assigned_courses.add(self.course)

        gate = ClearanceGateSetting.get_settings()
        gate.is_test_50_gate_enabled = False
        gate.is_exam_100_gate_enabled = False
        gate.save()

    def test_01_all_mcq_exam_cumulative_points_ungraded_until_finalized_and_hidden_until_released(self):
        exam = Exam.objects.create(
            title="Epidemiology MCQ Final",
            course=self.course,
            lecturer=self.lecturer,
            duration_minutes=60,
            is_published=True,
            is_active=True,
            is_approved_by_dean=True,
            is_results_released=False,
            pass_mark=60.0
        )
        q1 = Question.objects.create(
            exam=exam, question_type="mcq", question_text="Q1",
            option_a="A1", option_b="B1", correct_option="A", points=25.0, section="A"
        )
        q2 = Question.objects.create(
            exam=exam, question_type="mcq", question_text="Q2",
            option_a="A2", option_b="B2", correct_option="B", points=35.0, section="A"
        )

        # Student starts & submits all-MCQ exam
        self.client.force_authenticate(user=self.student)
        start_res = self.client.post(f"/api/exams/{exam.id}/start_attempt/")
        self.assertEqual(start_res.status_code, status.HTTP_201_CREATED)
        attempt_id = start_res.data["id"]

        sub_res = self.client.post(f"/api/attempts/{attempt_id}/submit/", {
            "answers": {str(q1.id): "A", str(q2.id): "B"},
            "is_manual_click": True,
            "submission_type": "manual"
        }, format="json")
        self.assertEqual(sub_res.status_code, status.HTTP_200_OK)

        # Student must NOT see score/passed/points before results are released
        self.assertIsNone(sub_res.data["score"])
        self.assertIsNone(sub_res.data["passed"])
        self.assertIsNone(sub_res.data["earned_points"])
        self.assertFalse(sub_res.data["results_released"])

        stu_results = self.client.get(f"/api/attempts/{attempt_id}/results/")
        self.assertEqual(stu_results.status_code, status.HTTP_200_OK)
        self.assertFalse(stu_results.data["is_results_released"])
        self.assertEqual(stu_results.data["questions"], [])

        # Lecturer views attempt BEFORE final grading: must be UNGRADED with passed=None
        self.client.force_authenticate(user=self.lecturer)
        lec_attempt = self.client.get(f"/api/attempts/{attempt_id}/")
        self.assertEqual(lec_attempt.status_code, status.HTTP_200_OK)
        self.assertFalse(lec_attempt.data["is_graded"])
        self.assertEqual(lec_attempt.data["grading_status"], "Ungraded")
        self.assertIsNone(lec_attempt.data["passed"])
        # Cumulative points = 25 + 35 = 60.0 (not scaled to 100!)
        self.assertEqual(lec_attempt.data["score"], 60.0)
        self.assertEqual(lec_attempt.data["earned_points"], 60.0)
        self.assertEqual(lec_attempt.data["total_points"], 60.0)

        # Lecturer finalizes grade via grade_structured
        grade_res = self.client.post(f"/api/attempts/{attempt_id}/grade_structured/", {
            "grades": {
                str(q1.id): {"points_awarded": 25.0, "max_points": 25.0, "comment": "Correct"},
                str(q2.id): {"points_awarded": 35.0, "max_points": 35.0, "comment": "Correct"},
            },
            "feedback": "Well done!"
        }, format="json")
        self.assertEqual(grade_res.status_code, status.HTTP_200_OK)
        self.assertTrue(grade_res.data["is_graded"])
        self.assertTrue(grade_res.data["passed"])
        self.assertEqual(grade_res.data["score"], 60.0)
        self.assertEqual(grade_res.data["earned_points"], 60.0)
        self.assertEqual(grade_res.data["total_points"], 60.0)

        # Student STILL cannot see results until exam results are released
        self.client.force_authenticate(user=self.student)
        stu_before_release = self.client.get(f"/api/attempts/{attempt_id}/results/")
        self.assertFalse(stu_before_release.data["is_results_released"])
        self.assertIsNone(stu_before_release.data["attempt"]["score"])

        # Release results -> student now sees final cumulative score and passed outcome
        exam.is_results_released = True
        exam.save()
        stu_after_release = self.client.get(f"/api/attempts/{attempt_id}/results/")
        self.assertTrue(stu_after_release.data["is_results_released"])
        self.assertEqual(stu_after_release.data["attempt"]["score"], 60.0)
        self.assertTrue(stu_after_release.data["attempt"]["passed"])
        self.assertEqual(stu_after_release.data["attempt"]["earned_points"], 60.0)
        self.assertEqual(stu_after_release.data["attempt"]["total_points"], 60.0)

    def test_02_exam_cumulative_points_add_up_to_final_score_and_evaluate_strictly_against_set_pass_mark(self):
        """
        Tests two real university scenarios:
        1) 70-mark exam with pass_mark=45: awarding 15 + 25 = 40 MUST produce final score 40 (FAILED, NOT inflated to 57.14%).
           Revising to 15 + 32 = 47 MUST produce final score 47 (PASSED).
        2) Optional-questions exam totaling 120 paper marks with pass_mark=50:
           awarding 20 + 18 + 16 = 54 MUST produce final score 54 (PASSED, NOT deflated to 45%).
        """
        exam = Exam.objects.create(
            title="Biostatistics 70-Mark Final Exam",
            course=self.course,
            lecturer=self.lecturer,
            duration_minutes=90,
            is_published=True,
            is_active=True,
            is_approved_by_dean=True,
            is_results_released=False,
            pass_mark=45.0
        )
        q_mcq = Question.objects.create(
            exam=exam, question_type="mcq", question_text="Mean of 2 and 4?",
            option_a="3", option_b="5", correct_option="A", points=20.0, section="A"
        )
        q_essay = Question.objects.create(
            exam=exam, question_type="structured", question_text="Explain p-values.",
            points=50.0, section="B"
        )

        self.client.force_authenticate(user=self.student)
        attempt_id = self.client.post(f"/api/exams/{exam.id}/start_attempt/").data["id"]
        self.client.post(f"/api/attempts/{attempt_id}/submit/", {
            "answers": {
                str(q_mcq.id): "A",
                str(q_essay.id): {"text": "A p-value measures statistical evidence."}
            },
            "is_manual_click": True,
            "submission_type": "manual"
        }, format="json")

        # Lecturer adjusts MCQ to 15 and essay to 25 -> cumulative = 40.0 < 45.0 => FAILED
        self.client.force_authenticate(user=self.lecturer)
        res_fail = self.client.post(f"/api/attempts/{attempt_id}/grade_structured/", {
            "grades": {
                str(q_mcq.id): {"points_awarded": 15.0, "max_points": 20.0, "comment": "Partial"},
                str(q_essay.id): {"points_awarded": 25.0, "max_points": 50.0, "comment": "Partial explanation"}
            },
            "feedback": "Needs deeper interpretation."
        }, format="json")
        self.assertEqual(res_fail.status_code, status.HTTP_200_OK)
        self.assertEqual(res_fail.data["earned_points"], 40.0)
        self.assertEqual(res_fail.data["total_points"], 70.0)
        self.assertEqual(res_fail.data["score"], 40.0)
        self.assertTrue(res_fail.data["is_graded"])
        self.assertFalse(res_fail.data["passed"])

        # Lecturer revises essay to 32 -> cumulative = 15 + 32 = 47.0 >= 45.0 => PASSED
        res_pass = self.client.post(f"/api/attempts/{attempt_id}/grade_structured/", {
            "grades": {
                str(q_mcq.id): {"points_awarded": 15.0, "max_points": 20.0, "comment": "Partial"},
                str(q_essay.id): {"points_awarded": 32.0, "max_points": 50.0, "comment": "Revised after review"}
            },
            "feedback": "Good statistical reasoning."
        }, format="json")
        self.assertEqual(res_pass.status_code, status.HTTP_200_OK)
        self.assertEqual(res_pass.data["earned_points"], 47.0)
        self.assertEqual(res_pass.data["total_points"], 70.0)
        self.assertEqual(res_pass.data["score"], 47.0)
        self.assertTrue(res_pass.data["passed"])

        # Optional-question exam (120 paper marks total, student answers 2 of 4 essays, pass_mark = 50.0)
        opt_exam = Exam.objects.create(
            title="Health Policy Optional Sections Exam",
            course=self.course,
            lecturer=self.lecturer,
            duration_minutes=120,
            is_published=True,
            is_active=True,
            is_approved_by_dean=True,
            is_results_released=False,
            pass_mark=50.0
        )
        oq1 = Question.objects.create(exam=opt_exam, question_type="mcq", question_text="Core Q", option_a="Yes", option_b="No", correct_option="A", points=20.0, section="A")
        oq2 = Question.objects.create(exam=opt_exam, question_type="structured", question_text="Opt 1", points=25.0, section="B")
        oq3 = Question.objects.create(exam=opt_exam, question_type="structured", question_text="Opt 2", points=25.0, section="B")
        oq4 = Question.objects.create(exam=opt_exam, question_type="structured", question_text="Opt 3 (unattempted)", points=25.0, section="B")
        oq5 = Question.objects.create(exam=opt_exam, question_type="structured", question_text="Opt 4 (unattempted)", points=25.0, section="B")

        self.client.force_authenticate(user=self.student)
        opt_att_id = self.client.post(f"/api/exams/{opt_exam.id}/start_attempt/").data["id"]
        self.client.post(f"/api/attempts/{opt_att_id}/submit/", {
            "answers": {str(oq1.id): "A", str(oq2.id): {"text": "Answer 1"}, str(oq3.id): {"text": "Answer 2"}},
            "is_manual_click": True,
            "submission_type": "manual"
        }, format="json")

        self.client.force_authenticate(user=self.lecturer)
        opt_res = self.client.post(f"/api/attempts/{opt_att_id}/grade_structured/", {
            "grades": {
                str(oq2.id): {"points_awarded": 18.0, "max_points": 25.0},
                str(oq3.id): {"points_awarded": 16.0, "max_points": 25.0},
                str(oq4.id): {"points_awarded": 0.0, "max_points": 25.0},
                str(oq5.id): {"points_awarded": 0.0, "max_points": 25.0},
            }
        }, format="json")
        self.assertEqual(opt_res.status_code, status.HTTP_200_OK)
        # 20 (MCQ) + 18 + 16 = 54.0 >= 50.0 => PASSED
        self.assertEqual(opt_res.data["score"], 54.0)
        self.assertEqual(opt_res.data["earned_points"], 54.0)
        self.assertEqual(opt_res.data["total_points"], 120.0)
        self.assertTrue(opt_res.data["passed"])

    def test_03_test_grading_works_seamlessly_and_existing_data_computes_breakdown(self):
        test_obj = Test.objects.create(
            title="Epidemiology Continuous Assessment",
            course=self.course,
            lecturer=self.lecturer,
            duration_minutes=45,
            is_published=True,
            is_results_released=False,
            pass_percentage=50.0,
            allowed_attempts=1
        )
        tq1 = TestQuestion.objects.create(
            test=test_obj, question_type="mcq", question_text="Incidence measures?",
            option_a="New cases", option_b="Total cases", correct_answer="A", points=4.0
        )
        tq2 = TestQuestion.objects.create(
            test=test_obj, question_type="short", question_text="Define herd immunity briefly.",
            correct_answer="", points=6.0
        )

        # Student submits test (tq2 is open-ended short answer -> ungraded on submit!)
        self.client.force_authenticate(user=self.student)
        start_res = self.client.post(f"/api/tests/{test_obj.id}/start_attempt/")
        self.assertEqual(start_res.status_code, status.HTTP_201_CREATED)
        t_attempt_id = start_res.data["id"]

        sub_res = self.client.post(f"/api/test-attempts/{t_attempt_id}/submit/", {
            "answers": {
                str(tq1.id): "A",
                str(tq2.id): {"text": "Indirect protection when a high percentage of population is immune."}
            },
            "is_manual_click": True,
            "submission_type": "manual"
        }, format="json")
        self.assertEqual(sub_res.status_code, status.HTTP_200_OK)
        self.assertFalse(sub_res.data["results_released"])
        self.assertIsNone(sub_res.data["score"])

        # Lecturer grades the test attempt seamlessly via /api/test-attempts/{id}/grade_structured/
        self.client.force_authenticate(user=self.lecturer)
        lec_before = self.client.get(f"/api/test-attempts/{t_attempt_id}/")
        self.assertFalse(lec_before.data["is_graded"])
        self.assertIsNone(lec_before.data["passed"])

        grade_res = self.client.post(f"/api/test-attempts/{t_attempt_id}/grade_structured/", {
            "grades": {
                str(tq1.id): {"points_awarded": 4.0, "max_points": 4.0, "comment": "Correct"},
                str(tq2.id): {"points_awarded": 5.0, "max_points": 6.0, "comment": "Clear definition"}
            },
            "feedback": "Strong test performance."
        }, format="json")
        self.assertEqual(grade_res.status_code, status.HTTP_200_OK)
        self.assertTrue(grade_res.data["is_graded"])
        self.assertTrue(grade_res.data["passed"])
        self.assertEqual(grade_res.data["earned_points"], 9.0)
        self.assertEqual(grade_res.data["total_points"], 10.0)
        self.assertEqual(grade_res.data["score"], 90.0)
        self.assertEqual(grade_res.data["feedback"], "Strong test performance.")

        # Existing legacy TestAttempt (created directly without structured_grades) calculates breakdown seamlessly
        legacy_test = Test.objects.create(
            title="Legacy Auto-Graded Quiz",
            course=self.course,
            lecturer=self.lecturer,
            duration_minutes=20,
            is_published=True,
            is_results_released=True,
            pass_percentage=50.0
        )
        lq1 = TestQuestion.objects.create(
            test=legacy_test, question_type="mcq", question_text="2 + 2?",
            option_a="4", option_b="5", correct_answer="A", points=5.0
        )
        legacy_att = TestAttempt.objects.create(
            student=self.student,
            test=legacy_test,
            answers={str(lq1.id): "A"},
            score=100.0,
            passed=True,
            completed_at=timezone.now()
        )
        legacy_res = self.client.get(f"/api/test-attempts/{legacy_att.id}/")
        self.assertEqual(legacy_res.status_code, status.HTTP_200_OK)
        self.assertTrue(legacy_res.data["is_graded"])
        self.assertTrue(legacy_res.data["passed"])
        self.assertEqual(legacy_res.data["earned_points"], 5.0)
        self.assertEqual(legacy_res.data["total_points"], 5.0)
