import base64
import io
import json
import zipfile
from datetime import time, timedelta
from django.test import TestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient
from ciu_portal.models import (
    User, Faculty, Course, CourseUnit, Exam, Question, ExamAttempt,
    ExamTimetable, ProctorSnapshot, ClearanceGateSetting, SystemLog
)


# 1x1 tiny valid JPEG base64 sample for screenshot export testing
SAMPLE_JPEG_DATA_URL = (
    "data:image/jpeg;base64,"
    + base64.b64encode(
        b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
        b"\xff\xdb\x00C\x00\x08\x06\x06\x07\x06\x05\x08\x07\x07\x07\t\t\x08\n\x0c"
        b"\x14\r\x0c\x0b\x0b\x0c\x19\x12\x13\x0f\x14\x1d\x1a\x1f\x1e\x1d\x1a\x1c"
        b"\x1c $.' \",#\x1c\x1c(7),01444\x1f'9=82<.342\xff\xc0\x00\x0b\x08\x00\x01"
        b"\x00\x01\x01\x01\x11\x00\xff\xc4\x00\x1f\x00\x00\x01\x05\x01\x01\x01\x01"
        b"\x01\x01\x00\x00\x00\x00\x00\x00\x00\x00\x01\x02\x03\x04\x05\x06\x07\x08"
        b"\t\n\x0b\xff\xda\x00\x08\x01\x01\x00\x00?\x00\xfb\xd2\x8a(\x03\xff\xd9"
    ).decode("ascii")
)


class ProctoringCameraScopingExportTests(TestCase):
    def setUp(self):
        self.client = APIClient()

        gate = ClearanceGateSetting.get_settings()
        gate.is_exam_100_gate_enabled = False
        gate.is_test_50_gate_enabled = False
        gate.save()

        self.fac_sci = Faculty.objects.create(name="Faculty of Science & Tech", code="FST_QA")
        self.fac_bus = Faculty.objects.create(name="Faculty of Business", code="FBA_QA")

        self.course_cs = Course.objects.create(name="BSc Computer Science", code="CS_QA", faculty=self.fac_sci)
        self.course_ba = Course.objects.create(name="BBA Management", code="BA_QA", faculty=self.fac_bus)

        self.unit_cs1 = CourseUnit.objects.create(
            code="CS101_QA", name="Algorithms", course=self.course_cs, year_of_study=1, semester=1
        )
        self.unit_cs2 = CourseUnit.objects.create(
            code="CS102_QA", name="Networks", course=self.course_cs, year_of_study=1, semester=1
        )

        self.admin = User.objects.create_user(
            username="admin_qa_proc", email="admin_qa@ciu.ac.ug", password="pw", role="admin", must_change_password=False
        )
        self.sec_sci = User.objects.create_user(
            username="sec_sci_qa", email="sec_sci@ciu.ac.ug", password="pw",
            role="faculty_secretary", faculty=self.fac_sci, must_change_password=False
        )
        self.lec_a = User.objects.create_user(
            username="lec_a_qa", email="leca@ciu.ac.ug", password="pw",
            role="lecturer", faculty=self.fac_sci, must_change_password=False
        )
        self.lec_b = User.objects.create_user(
            username="lec_b_qa", email="lecb@ciu.ac.ug", password="pw",
            role="lecturer", faculty=self.fac_sci, must_change_password=False
        )
        # Both lecturers belong to the SAME faculty & course to prove strict per-lecturer exam scoping
        self.lec_a.assigned_courses.add(self.course_cs)
        self.lec_b.assigned_courses.add(self.course_cs)
        self.unit_cs1.lecturers.add(self.lec_a)
        self.unit_cs2.lecturers.add(self.lec_b)

        self.student_sci = User.objects.create_user(
            username="stu_sci_qa", email="stusci@ciu.ac.ug", password="pw",
            role="student", faculty=self.fac_sci, reg_number="CIU/SCI/001",
            tuition_paid_percentage=100.0, must_change_password=False
        )
        self.student_bus = User.objects.create_user(
            username="stu_bus_qa", email="stubus@ciu.ac.ug", password="pw",
            role="student", faculty=self.fac_bus, reg_number="CIU/BUS/002",
            tuition_paid_percentage=100.0, must_change_password=False
        )

        self.exam_a = Exam.objects.create(
            title="Algorithms Final Exam",
            course=self.course_cs,
            course_unit=self.unit_cs1,
            lecturer=self.lec_a,
            duration_minutes=90,
            is_published=True,
            is_active=True,
            is_approved_by_dean=True,
            is_results_released=True,
            pass_mark=50.0,
        )
        Question.objects.create(
            exam=self.exam_a, question_type="mcq", question_text="Big-O of binary search?",
            option_a="O(log n)", option_b="O(n)", option_c="O(n^2)", option_d="O(1)",
            correct_option="A", points=5.0
        )

        self.exam_b = Exam.objects.create(
            title="Networks Final Exam",
            course=self.course_cs,
            course_unit=self.unit_cs2,
            lecturer=self.lec_b,
            duration_minutes=90,
            is_published=True,
            is_active=True,
            is_approved_by_dean=True,
            pass_mark=50.0,
        )

        self.exam_bus = Exam.objects.create(
            title="Business Ethics Exam",
            course=self.course_ba,
            lecturer=self.admin,
            duration_minutes=60,
            is_published=True,
            is_active=True,
            is_approved_by_dean=True,
            pass_mark=50.0,
        )

    def test_camera_off_blocked_and_face_away_logged_and_attached_to_scorecard(self):
        """Camera off, blocked camera, and face-not-visible violations are logged and attached to scorecard summary."""
        self.client.force_authenticate(user=self.student_sci)
        res_start = self.client.post(f"/api/exams/{self.exam_a.id}/start_attempt/")
        self.assertEqual(res_start.status_code, status.HTTP_201_CREATED)
        attempt_id = res_start.data["id"]

        # 1. Student chooses to continue without camera
        res_off = self.client.post("/api/proctoring-monitor/log_camera_state/", {
            "exam_id": self.exam_a.id,
            "attempt_id": attempt_id,
            "camera_state": "camera_off",
            "is_camera_active": False,
            "is_mic_active": False,
            "details": "Student continued without camera/mic access."
        }, format="json")
        self.assertEqual(res_off.status_code, status.HTTP_201_CREATED)

        # 2. Student enables camera, then blocks lens with tape
        res_blk = self.client.post("/api/proctoring-monitor/log_camera_state/", {
            "exam_id": self.exam_a.id,
            "attempt_id": attempt_id,
            "camera_state": "camera_blocked",
            "is_camera_active": True,
            "details": "Camera lens obscured with masking tape.",
            "image_data": SAMPLE_JPEG_DATA_URL
        }, format="json")
        self.assertEqual(res_blk.status_code, status.HTTP_201_CREATED)

        # 3. Student turns camera away from face
        res_face = self.client.post("/api/proctoring-monitor/log_camera_state/", {
            "exam_id": self.exam_a.id,
            "attempt_id": attempt_id,
            "camera_state": "face_not_visible",
            "is_camera_active": True,
            "details": "Candidate face turned away / out of frame.",
            "image_data": SAMPLE_JPEG_DATA_URL
        }, format="json")
        self.assertEqual(res_face.status_code, status.HTTP_201_CREATED)

        # 4. Camera-off heartbeat via stream_snapshot succeeds even with empty image_data
        res_hb = self.client.post("/api/proctoring-monitor/stream_snapshot/", {
            "exam_id": self.exam_a.id,
            "attempt_id": attempt_id,
            "image_data": "",
            "is_camera_active": False,
            "camera_state": "camera_off",
            "flag_reason": "Camera Off Violation"
        }, format="json")
        self.assertEqual(res_hb.status_code, status.HTTP_201_CREATED)

        # Submit attempt and inspect scorecard as lecturer
        self.client.post(f"/api/attempts/{attempt_id}/submit/", {
            "answers": {}, "submission_type": "manual", "is_manual_click": True
        }, format="json")

        self.client.force_authenticate(user=self.lec_a)
        res_card = self.client.get(f"/api/attempts/{attempt_id}/results/")
        self.assertEqual(res_card.status_code, status.HTTP_200_OK)
        att_data = res_card.data["attempt"]
        ps = att_data["proctoring_summary"]

        self.assertTrue(ps["has_proctoring_violation"])
        self.assertTrue(ps["camera_was_off"])
        self.assertTrue(ps["camera_was_blocked"])
        self.assertTrue(ps["face_not_visible_detected"])
        self.assertGreaterEqual(ps["total_camera_violations"], 3)
        self.assertIn("PROCTORING VIOLATION", ps["grading_advisory"])
        self.assertTrue(SystemLog.objects.filter(user=self.student_sci, action="PROCTORING_CAMERA_OFF_VIOLATION").exists())
        self.assertTrue(SystemLog.objects.filter(user=self.student_sci, action="PROCTORING_CAMERA_BLOCKED_VIOLATION").exists())
        self.assertTrue(SystemLog.objects.filter(user=self.student_sci, action="PROCTORING_FACE_NOT_VISIBLE_VIOLATION").exists())

    def test_lecturers_only_see_their_own_set_exams_and_timetabled_slots(self):
        """Lecturer A cannot see Lecturer B's exam even when both share the same faculty and course."""
        self.client.force_authenticate(user=self.lec_a)
        res_a = self.client.get("/api/exams/")
        self.assertEqual(res_a.status_code, status.HTTP_200_OK)
        items_a = res_a.data if isinstance(res_a.data, list) else res_a.data.get("results", [])
        ids_a = [e["id"] for e in items_a]
        self.assertIn(self.exam_a.id, ids_a)
        self.assertNotIn(self.exam_b.id, ids_a)

        self.client.force_authenticate(user=self.lec_b)
        res_b = self.client.get("/api/exams/")
        self.assertEqual(res_b.status_code, status.HTTP_200_OK)
        items_b = res_b.data if isinstance(res_b.data, list) else res_b.data.get("results", [])
        ids_b = [e["id"] for e in items_b]
        self.assertIn(self.exam_b.id, ids_b)
        self.assertNotIn(self.exam_a.id, ids_b)

    def test_lecturer_can_only_set_one_exam_per_timetabled_slot(self):
        """Prevents duplicate exams on the same ExamTimetable slot (both form create and TXT upload)."""
        future_date = (timezone.now() + timedelta(days=5)).date()
        slot = ExamTimetable.objects.create(
            faculty=self.fac_sci,
            course=self.course_cs,
            course_unit=self.unit_cs1,
            lecturer=self.lec_a,
            title="CS101 Scheduled Slot",
            exam_date=future_date,
            start_time=time(9, 0),
            end_time=time(11, 0),
            venue="Lab 1",
            year_of_study=1,
            semester=1,
            academic_year="2026/2027",
        )

        self.client.force_authenticate(user=self.lec_a)
        # First exam on this slot succeeds
        res1 = self.client.post("/api/exams/", {
            "title": "Algorithms Paper 1",
            "course": self.course_cs.id,
            "course_unit": self.unit_cs1.id,
            "timetable": slot.id,
            "duration_minutes": 120,
            "pass_mark": 50.0,
        }, format="json")
        self.assertEqual(res1.status_code, status.HTTP_201_CREATED)

        # Second exam on the EXACT same slot is blocked!
        res2 = self.client.post("/api/exams/", {
            "title": "Algorithms Duplicate Paper",
            "course": self.course_cs.id,
            "course_unit": self.unit_cs1.id,
            "timetable": slot.id,
            "duration_minutes": 120,
            "pass_mark": 50.0,
        }, format="json")
        self.assertEqual(res2.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Duplicate Exam Prevented", str(res2.data))

    def test_proctoring_live_feeds_role_scoping_and_filtered_exports(self):
        """Lecturers, faculty secretaries, and admins see scoped live feeds and can export CSV & ZIP by exam/faculty/date."""
        snap_sci = ProctorSnapshot.objects.create(
            student=self.student_sci,
            exam=self.exam_a,
            assessment_type="exam",
            image_data=SAMPLE_JPEG_DATA_URL,
            is_camera_active=True,
            camera_state="camera_blocked",
            flag_reason="Camera lens covered"
        )
        snap_bus = ProctorSnapshot.objects.create(
            student=self.student_bus,
            exam=self.exam_bus,
            assessment_type="exam",
            image_data=SAMPLE_JPEG_DATA_URL,
            is_camera_active=False,
            camera_state="camera_off",
            flag_reason="Camera off violation"
        )

        # 1. Faculty Secretary (Science) sees Science live feed ONLY
        self.client.force_authenticate(user=self.sec_sci)
        res_sec = self.client.get("/api/proctoring-monitor/live_feeds/")
        self.assertEqual(res_sec.status_code, status.HTTP_200_OK)
        sec_ids = [s["id"] for s in res_sec.data]
        self.assertIn(snap_sci.id, sec_ids)
        self.assertNotIn(snap_bus.id, sec_ids)

        # 2. Lecturer A sees Science live feed for exam_a ONLY
        self.client.force_authenticate(user=self.lec_a)
        res_lec = self.client.get("/api/proctoring-monitor/live_feeds/")
        self.assertEqual(res_lec.status_code, status.HTTP_200_OK)
        lec_ids = [s["id"] for s in res_lec.data]
        self.assertIn(snap_sci.id, lec_ids)
        self.assertNotIn(snap_bus.id, lec_ids)

        # 3. Admin sees BOTH live feeds
        self.client.force_authenticate(user=self.admin)
        res_adm = self.client.get("/api/proctoring-monitor/live_feeds/")
        self.assertEqual(res_adm.status_code, status.HTTP_200_OK)
        adm_ids = [s["id"] for s in res_adm.data]
        self.assertIn(snap_sci.id, adm_ids)
        self.assertIn(snap_bus.id, adm_ids)

        # 4. Export CSV filtered by faculty & date
        today_str = timezone.localtime(timezone.now()).strftime("%Y-%m-%d")
        res_csv = self.client.get(
            f"/api/proctoring-monitor/export_logs_csv/?faculty={self.fac_sci.code}&exam_id={self.exam_a.id}&date_from={today_str}&date_to={today_str}"
        )
        self.assertEqual(res_csv.status_code, status.HTTP_200_OK)
        self.assertIn("text/csv", res_csv["Content-Type"])
        csv_body = res_csv.content.decode("utf-8")
        self.assertIn("stu_sci_qa", csv_body)
        self.assertIn("camera_blocked", csv_body)
        self.assertNotIn("stu_bus_qa", csv_body)

        # 5. Export Screenshots + Logs ZIP archive filtered by exam, faculty & date
        res_zip = self.client.get(
            f"/api/proctoring-monitor/export_screenshots_zip/?faculty={self.fac_sci.code}&exam_id={self.exam_a.id}&date_from={today_str}&date_to={today_str}"
        )
        self.assertEqual(res_zip.status_code, status.HTTP_200_OK)
        self.assertIn("application/zip", res_zip["Content-Type"])

        zf = zipfile.ZipFile(io.BytesIO(res_zip.content), "r")
        names = zf.namelist()
        self.assertIn("proctoring_logs.csv", names)
        self.assertIn("summary.json", names)
        jpg_files = [n for n in names if n.startswith("screenshots/") and n.endswith(".jpg")]
        self.assertEqual(len(jpg_files), 1)
        summary = json.loads(zf.read("summary.json").decode("utf-8"))
        self.assertEqual(summary["screenshots_included"], 1)
        self.assertEqual(summary["flagged_records"], 1)

    def test_exact_no_face_and_camera_on_off_counts_without_hardcoding_or_heartbeat_inflation(self):
        """Proctoring violation counts reflect exact real occurrences (e.g. 5 no-face, 6 camera-on, 1 camera-off, 0 blocked) with no heartbeat inflation."""
        self.client.force_authenticate(user=self.student_sci)
        res_start = self.client.post(f"/api/exams/{self.exam_a.id}/start_attempt/")
        self.assertEqual(res_start.status_code, status.HTTP_201_CREATED)
        attempt_id = res_start.data["id"]

        # Simulate 5 distinct no-face-detection incidents alternating with camera_on
        for i in range(5):
            r_on = self.client.post("/api/proctoring-monitor/log_camera_state/", {
                "exam_id": self.exam_a.id,
                "attempt_id": attempt_id,
                "camera_state": "camera_on",
                "is_camera_active": True,
                "details": f"Camera active check #{i + 1}",
                "image_data": SAMPLE_JPEG_DATA_URL,
            }, format="json")
            self.assertEqual(r_on.status_code, status.HTTP_201_CREATED)

            r_nf = self.client.post("/api/proctoring-monitor/log_camera_state/", {
                "exam_id": self.exam_a.id,
                "attempt_id": attempt_id,
                "camera_state": "face_not_visible",
                "is_camera_active": True,
                "details": f"No face detected incident #{i + 1}",
                "image_data": SAMPLE_JPEG_DATA_URL,
            }, format="json")
            self.assertEqual(r_nf.status_code, status.HTTP_201_CREATED)

        # Turn camera off once
        r_off = self.client.post("/api/proctoring-monitor/log_camera_state/", {
            "exam_id": self.exam_a.id,
            "attempt_id": attempt_id,
            "camera_state": "camera_off",
            "is_camera_active": False,
            "is_mic_active": False,
            "details": "Camera turned off once",
        }, format="json")
        self.assertEqual(r_off.status_code, status.HTTP_201_CREATED)

        # Send 4 periodic heartbeats while STILL camera_off -> must NOT inflate camera_off_incidents
        for _ in range(4):
            r_hb = self.client.post("/api/proctoring-monitor/stream_snapshot/", {
                "exam_id": self.exam_a.id,
                "attempt_id": attempt_id,
                "image_data": "",
                "is_camera_active": False,
                "camera_state": "camera_off",
                "flag_reason": "Camera Off Violation",
            }, format="json")
            self.assertEqual(r_hb.status_code, status.HTTP_201_CREATED)

        # Re-enable camera (6th camera_on transition)
        r_on_final = self.client.post("/api/proctoring-monitor/log_camera_state/", {
            "exam_id": self.exam_a.id,
            "attempt_id": attempt_id,
            "camera_state": "camera_on",
            "is_camera_active": True,
            "details": "Camera re-enabled",
            "image_data": SAMPLE_JPEG_DATA_URL,
        }, format="json")
        self.assertEqual(r_on_final.status_code, status.HTTP_201_CREATED)

        self.client.post(f"/api/attempts/{attempt_id}/submit/", {
            "answers": {}, "submission_type": "manual", "is_manual_click": True
        }, format="json")

        self.client.force_authenticate(user=self.lec_a)
        res_card = self.client.get(f"/api/attempts/{attempt_id}/results/")
        self.assertEqual(res_card.status_code, status.HTTP_200_OK)
        ps = res_card.data["attempt"]["proctoring_summary"]

        self.assertEqual(ps["face_not_visible_incidents"], 5)
        self.assertEqual(ps["camera_on_incidents"], 6)
        self.assertEqual(ps["camera_off_incidents"], 1)
        self.assertEqual(ps["camera_blocked_incidents"], 0)
        self.assertEqual(ps["total_camera_violations"], 6)
        self.assertEqual(ps["snapshots_count"], 16)

    def test_individual_database_snapshots_archive_prune_date_and_download(self):
        """Staff can browse stored DB snapshots with prune dates, inspect an individual snapshot, download its image, and update/pin its prune date."""
        snap = ProctorSnapshot.objects.create(
            student=self.student_sci,
            exam=self.exam_a,
            assessment_type="exam",
            image_data=SAMPLE_JPEG_DATA_URL,
            is_camera_active=True,
            camera_state="camera_blocked",
            flag_reason="Masking tape over lens"
        )
        # Automatic prune_at populated by retention policy
        self.assertIsNotNone(snap.prune_at)

        self.client.force_authenticate(user=self.admin)

        # 1. Browse database archive filtered to snapshots with a prune date
        res_arch = self.client.get("/api/proctoring-monitor/archive/?prune_status=with_prune_date")
        self.assertEqual(res_arch.status_code, status.HTTP_200_OK)
        self.assertGreaterEqual(res_arch.data["count"], 1)
        self.assertGreaterEqual(res_arch.data["with_prune_date_count"], 1)
        ids = [item["id"] for item in res_arch.data["results"]]
        self.assertIn(snap.id, ids)

        # 2. Retrieve individual snapshot record with full prune metadata
        res_one = self.client.get(f"/api/proctoring-monitor/{snap.id}/")
        self.assertEqual(res_one.status_code, status.HTTP_200_OK)
        self.assertEqual(res_one.data["id"], snap.id)
        self.assertTrue(res_one.data["has_explicit_prune_date"])
        self.assertIsNotNone(res_one.data["effective_prune_at"])
        self.assertIn("EAT", res_one.data["effective_prune_at_eat"])
        self.assertGreater(res_one.data["image_size_kb"], 0)

        # 3. Download individual snapshot image bytes
        res_img = self.client.get(f"/api/proctoring-monitor/{snap.id}/download_image/")
        self.assertEqual(res_img.status_code, status.HTTP_200_OK)
        self.assertEqual(res_img["Content-Type"], "image/jpeg")
        self.assertTrue(res_img.content.startswith(b"\xff\xd8"))

        # 4. Update individual prune date to a custom future date
        future_day = (timezone.now() + timedelta(days=45)).date().isoformat()
        res_upd = self.client.post(f"/api/proctoring-monitor/{snap.id}/update_prune_date/", {
            "prune_at": future_day
        }, format="json")
        self.assertEqual(res_upd.status_code, status.HTTP_200_OK)
        self.assertIn(future_day, res_upd.data["effective_prune_at"])

        # 5. Pin snapshot (clear explicit prune_at)
        res_pin = self.client.post(f"/api/proctoring-monitor/{snap.id}/update_prune_date/", {
            "pin": True
        }, format="json")
        self.assertEqual(res_pin.status_code, status.HTTP_200_OK)
        self.assertFalse(res_pin.data["has_explicit_prune_date"])

        # 6. Faculty secretary for Science can inspect Science snapshot, NOT Business snapshot
        snap_bus = ProctorSnapshot.objects.create(
            student=self.student_bus,
            exam=self.exam_bus,
            assessment_type="exam",
            image_data=SAMPLE_JPEG_DATA_URL,
            is_camera_active=False,
            camera_state="camera_off",
        )
        self.client.force_authenticate(user=self.sec_sci)
        res_sec_ok = self.client.get(f"/api/proctoring-monitor/{snap.id}/")
        self.assertEqual(res_sec_ok.status_code, status.HTTP_200_OK)
        res_sec_denied = self.client.get(f"/api/proctoring-monitor/{snap_bus.id}/")
        self.assertEqual(res_sec_denied.status_code, status.HTTP_404_NOT_FOUND)
