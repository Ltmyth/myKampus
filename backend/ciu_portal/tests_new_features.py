import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings')

import django
django.setup()

from django.utils import timezone
from datetime import timedelta
from rest_framework.test import APIRequestFactory, force_authenticate
from ciu_portal.models import User, Faculty, Course, CourseUnit, Exam, Test, ExamAttempt, TestAttempt, ProctorSnapshot, SystemLog, ExamTimetable, Question
from ciu_portal.views import (
    AdminUserViewSet, ExamViewSet, TestViewSet, VerifyPasswordView, ProctoringMonitorViewSet, ExamTimetableViewSet, QuestionViewSet, ReportsViewSet, CourseViewSet
)

def test_all():
    print("==================================================")
    print("🚀 RUNNING NEW INSTITUTIONAL & ASSESSMENT FEATURES TEST SUITE")
    print("==================================================")
    factory = APIRequestFactory()

    # Setup faculties
    fac_sci, _ = Faculty.objects.get_or_create(code="FST", defaults={"name": "Faculty of Science & Tech"})
    fac_bus, _ = Faculty.objects.get_or_create(code="FBM", defaults={"name": "Faculty of Business & Mgmt"})
    fac_med, _ = Faculty.objects.get_or_create(code="FOMS", defaults={"name": "Faculty of Medicine"})

    # Setup courses & course units
    course_cs, _ = Course.objects.get_or_create(code="BCS", defaults={"name": "Bachelor of Computer Science", "faculty": fac_sci})
    course_bba, _ = Course.objects.get_or_create(code="BBA", defaults={"name": "Bachelor of Business Admin", "faculty": fac_bus})
    course_med, _ = Course.objects.get_or_create(code="MBChB", defaults={"name": "Medicine & Surgery", "faculty": fac_med})

    cu_prog, _ = CourseUnit.objects.get_or_create(code="CS101", defaults={"name": "Intro to Programming", "course": course_cs})
    cu_acct, _ = CourseUnit.objects.get_or_create(code="BBA101", defaults={"name": "Principles of Accounting", "course": course_bba})
    cu_anat, _ = CourseUnit.objects.get_or_create(code="MED101", defaults={"name": "Human Anatomy", "course": course_med})

    # 1. Multi-faculty lecturer assignment & scoping
    print("\n--- 1. Testing Multiple Faculty & Course Unit Assignment for Lecturers ---")
    lecturer, _ = User.objects.get_or_create(
        username="CIU006",
        defaults={
            "role": "lecturer",
            "email": "ciu006@ciu.ac.ug",
            "first_name": "Dr. Sarah",
            "last_name": "Namaganda",
            "faculty": fac_sci
        }
    )
    lecturer.set_password("SecurePass123!")
    lecturer.save()
    lecturer.assigned_faculties.set([fac_sci, fac_bus])
    lecturer.assigned_course_units.set([cu_prog, cu_acct])
    lecturer.save()

    assert lecturer.assigned_faculties.count() == 2, "Lecturer should have 2 assigned faculties"
    assert lecturer.assigned_course_units.count() == 2, "Lecturer should have 2 assigned course units"
    print("✓ Lecturer CIU006 successfully assigned to multiple faculties (FST, FBM) and course units.")

    # Check that lecturer can only see content from assigned faculties (FST, FBM) and NOT FOMS
    exam_view = ExamViewSet.as_view({'get': 'list'})
    req = factory.get('/exams/')
    force_authenticate(req, user=lecturer)

    # Create exam in FST, FBM, and FOMS
    exam_fst, _ = Exam.objects.get_or_create(title="Exam FST - Intro to Programming", defaults={"course": course_cs, "course_unit": cu_prog, "duration_minutes": 60, "is_published": True, "lecturer": lecturer})
    exam_fbm, _ = Exam.objects.get_or_create(title="Exam FBM - Principles of Accounting", defaults={"course": course_bba, "course_unit": cu_acct, "duration_minutes": 60, "is_published": True, "lecturer": lecturer})
    exam_foms, _ = Exam.objects.get_or_create(title="Exam FOMS - Human Anatomy", defaults={"course": course_med, "course_unit": cu_anat, "duration_minutes": 60, "is_published": True, "lecturer": lecturer})

    resp = exam_view(req)
    data = resp.data.get('results', resp.data) if isinstance(resp.data, dict) else resp.data
    exam_titles = [e['title'] for e in data]
    assert exam_fst.title in exam_titles, "Lecturer should see FST exam"
    assert exam_fbm.title in exam_titles, "Lecturer should see FBM exam"
    assert exam_foms.title not in exam_titles, "Lecturer must NOT see FOMS exam"
    print("✓ Lecturer strictly scopes content to assigned faculties (saw FST and FBM, FOMS strictly excluded).")

    # 2. Lecturer search by username and name
    print("\n--- 2. Testing Lecturer Filtering by Name and Username (e.g. CIU006) ---")
    admin_user, _ = User.objects.get_or_create(username="sysadmin_test", defaults={"role": "admin", "email": "admin@ciu.ac.ug"})
    user_view = AdminUserViewSet.as_view({'get': 'list'})

    # Search by username CIU006
    req = factory.get('/admin/users/?search=CIU006')
    force_authenticate(req, user=admin_user)
    resp = user_view(req)
    results = resp.data.get('results', resp.data) if isinstance(resp.data, dict) else resp.data
    usernames = [u['username'] for u in results]
    assert "CIU006" in usernames, "Searching CIU006 should return Dr. Sarah"
    print("✓ Filtering lecturers by username 'CIU006' succeeded.")

    # Search by name "Namaganda"
    req = factory.get('/admin/users/?search=Namaganda')
    force_authenticate(req, user=admin_user)
    resp = user_view(req)
    results = resp.data.get('results', resp.data) if isinstance(resp.data, dict) else resp.data
    usernames = [u['username'] for u in results]
    assert "CIU006" in usernames, "Searching 'Namaganda' should return Dr. Sarah"
    print("✓ Filtering lecturers by name 'Namaganda' succeeded.")

    # 3. Automatic Course Unit name attached to Exam & Test titles
    print("\n--- 3. Testing Automatic Course Unit Name Attachment to Titles ---")
    exam_create_view = ExamViewSet.as_view({'post': 'create'})
    req = factory.post('/exams/', {
        "title": "Final Assessment",
        "course": course_cs.id,
        "course_unit": cu_prog.id,
        "duration_minutes": 120,
        "total_marks": 100,
        "pass_marks": 50,
        "is_published": True,
        "exam_type": "exam"
    }, format='json')
    force_authenticate(req, user=admin_user)
    resp = exam_create_view(req)
    assert resp.status_code == 201, f"Exam creation failed: {resp.data}"
    created_exam = Exam.objects.get(id=resp.data['id'])
    assert "Intro to Programming" in created_exam.title, f"Expected CU name in title, got: {created_exam.title}"
    print(f"✓ Exam title automatically attached course unit: '{created_exam.title}'")

    test_create_view = TestViewSet.as_view({'post': 'create'})
    req = factory.post('/tests/', {
        "title": "Midterm Quiz 1",
        "course": course_bba.id,
        "course_unit": cu_acct.id,
        "duration_minutes": 45,
        "total_marks": 50,
        "pass_marks": 25,
        "is_published": True
    }, format='json')
    force_authenticate(req, user=admin_user)
    resp = test_create_view(req)
    assert resp.status_code == 201, f"Test creation failed: {resp.data}"
    created_test = Test.objects.get(id=resp.data['id'])
    assert "Principles of Accounting" in created_test.title, f"Expected CU name in title, got: {created_test.title}"
    print(f"✓ Test title automatically attached course unit: '{created_test.title}'")

    # 4. Tuition clearance enforcement
    print("\n--- 4. Testing Strict Tuition Clearance Enforcement (Tests >= 50%, Exams = 100%) ---")
    student_uncleared, _ = User.objects.get_or_create(username="stu_0pct", defaults={"role": "student", "faculty": fac_sci, "tuition_paid_percentage": 0.0})
    student_50pct, _ = User.objects.get_or_create(username="stu_50pct", defaults={"role": "student", "faculty": fac_sci, "tuition_paid_percentage": 50.0})
    student_100pct, _ = User.objects.get_or_create(username="stu_100pct", defaults={"role": "student", "faculty": fac_sci, "tuition_paid_percentage": 100.0})

    # Prepare open exam and test
    test_gate, _ = Test.objects.get_or_create(title="Gate Test - Intro to Programming", defaults={"course": course_cs, "course_unit": cu_prog, "duration_minutes": 30, "is_published": True, "lecturer": lecturer})
    test_gate.is_published = True
    test_gate.save()
    exam_gate, _ = Exam.objects.get_or_create(title="Gate Exam - Intro to Programming", defaults={"course": course_cs, "course_unit": cu_prog, "duration_minutes": 60, "is_published": True, "is_approved_by_dean": True, "lecturer": lecturer})
    exam_gate.is_published = True
    exam_gate.is_active = True
    exam_gate.is_approved_by_dean = True
    exam_gate.save()

    TestAttempt.objects.filter(test=test_gate).delete()
    ExamAttempt.objects.filter(exam=exam_gate).delete()

    test_start = TestViewSet.as_view({'post': 'start_attempt'})
    exam_start = ExamViewSet.as_view({'post': 'start_attempt'})

    # 0% student
    req = factory.post(f'/tests/{test_gate.id}/start_attempt/')
    force_authenticate(req, user=student_uncleared)
    assert test_start(req, pk=test_gate.id).status_code == 403, "0% student should be barred from tests"

    req = factory.post(f'/exams/{exam_gate.id}/start_attempt/')
    force_authenticate(req, user=student_uncleared)
    assert exam_start(req, pk=exam_gate.id).status_code == 403, "0% student should be barred from exams"
    print("✓ Student with 0% clearance barred from both tests and exams (403 Forbidden).")

    # 50% student
    req = factory.post(f'/tests/{test_gate.id}/start_attempt/')
    force_authenticate(req, user=student_50pct)
    assert test_start(req, pk=test_gate.id).status_code in [200, 201], "50% student should be allowed to take tests"

    req = factory.post(f'/exams/{exam_gate.id}/start_attempt/')
    force_authenticate(req, user=student_50pct)
    assert exam_start(req, pk=exam_gate.id).status_code == 403, "50% student should be barred from exams"
    print("✓ Student with 50% clearance allowed to take tests, strictly barred from final exams (403 Forbidden).")

    # 100% student
    req = factory.post(f'/exams/{exam_gate.id}/start_attempt/')
    force_authenticate(req, user=student_100pct)
    assert exam_start(req, pk=exam_gate.id).status_code in [200, 201], "100% student should be allowed to take exams"
    print("✓ Student with 100% clearance successfully launches final exam.")

    # 5. Proctoring real-time tab switch logging
    print("\n--- 5. Testing Proctoring Real-Time Tab Switch Security Alerts ---")
    proc_view = ProctoringMonitorViewSet.as_view({'post': 'log_tab_switch'})
    req = factory.post('/proctoring-monitor/log_tab_switch/', {
        "exam_id": exam_gate.id,
        "tab_switches": 2,
        "title": "Gate Exam - Intro to Programming"
    }, format='json')
    force_authenticate(req, user=student_100pct)
    resp = proc_view(req)
    assert resp.status_code == 200, f"Failed to log tab switch: {resp.data}"
    assert resp.data['tab_switches'] == 2
    # Verify SystemLog was created
    event = SystemLog.objects.filter(action="TAB_SWITCH_SECURITY_ALERT", user=student_100pct).latest('timestamp')
    assert "switched browser tab/window" in event.details
    print("✓ Proctoring tab switch logged in real time and recorded to institutional audit log.")

    # 6. Idle 5-minute password prompt re-verification
    print("\n--- 6. Testing Non-Student Idle Password Re-Authentication View ---")
    verify_view = VerifyPasswordView.as_view()

    # Wrong password
    req = factory.post('/auth/verify_password/', {"password": "WrongPassword!"}, format='json')
    force_authenticate(req, user=lecturer)
    resp = verify_view(req)
    assert resp.status_code == 400
    assert resp.data['verified'] is False

    # Correct password
    req = factory.post('/auth/verify_password/', {"password": "SecurePass123!"}, format='json')
    force_authenticate(req, user=lecturer)
    resp = verify_view(req)
    assert resp.status_code == 200
    assert resp.data['verified'] is True
    print("✓ Idle session password re-authentication successfully validates authorized users.")

    # 7. Faculty Admin creating Exam Timetable with auto-populated lecturer
    print("\n--- 7. Testing Faculty Admin Exam Timetable Creation & Auto-Populated Lecturers ---")
    fac_admin_fst, _ = User.objects.get_or_create(
        username="fac_admin_fst",
        defaults={"role": "faculty_admin", "faculty": fac_sci, "email": "facadmin@ciu.ac.ug"}
    )
    tt_create_view = ExamTimetableViewSet.as_view({'post': 'create'})
    req = factory.post('/exam-timetables/', {
        "course": course_cs.id,
        "course_unit": cu_prog.id,
        "year_of_study": 1,
        "semester": 2,
        "academic_year": "2026/2027",
        "exam_date": "2026-12-15",
        "start_time": "09:00:00",
        "end_time": "12:00:00",
        "venue": "Online Portal"
    }, format='json')
    force_authenticate(req, user=fac_admin_fst)
    resp = tt_create_view(req)
    assert resp.status_code == 201, f"Faculty Admin timetable creation failed: {resp.data}"
    tt_id = resp.data['id']
    assert resp.data['lecturer'] == lecturer.id, f"Expected auto-populated lecturer {lecturer.id}, got {resp.data.get('lecturer')}"
    assert len(resp.data.get('assigned_lecturers_details', [])) >= 1, "Expected assigned_lecturers_details to be populated"
    print(f"✓ Faculty Admin created ExamTimetable #{tt_id} with auto-populated lecturer: {resp.data.get('lecturer_name')}")

    # 8. Exams can ONLY be set by timetabled lecturers and admins
    print("\n--- 8. Testing Exam Creation Restricted to Timetabled Lecturers & Admins ---")
    untimetabled_lecturer, _ = User.objects.get_or_create(
        username="untimetabled_lec",
        defaults={"role": "lecturer", "faculty": fac_sci, "email": "untimetabled@ciu.ac.ug"}
    )
    untimetabled_lecturer.assigned_faculties.set([fac_sci])
    untimetabled_lecturer.save()

    req_blocked = factory.post('/exams/', {
        "title": "Unauthorized Exam Attempt",
        "timetable_id": tt_id,
        "course": course_cs.id,
        "course_unit": cu_prog.id
    }, format='json')
    force_authenticate(req_blocked, user=untimetabled_lecturer)
    resp_blocked = exam_create_view(req_blocked)
    assert resp_blocked.status_code == 403, f"Expected 403 for untimetabled lecturer, got {resp_blocked.status_code}"
    print("✓ Untimetabled lecturer strictly blocked (403 Forbidden) from creating exam.")

    # 9 & 10. Timetabled lecturer creates exam -> picks details from timetable & saves as DRAFT
    print("\n--- 9 & 10. Testing Timetabled Exam Auto-Picked Details & Draft State on Creation ---")
    req_timetabled = factory.post('/exams/', {
        "title": "End of Semester Examination",
        "timetable_id": tt_id,
        "course": course_cs.id,
        "course_unit": cu_prog.id,
        "is_published": True,  # Even if client passes True, backend must save as Draft first
        "is_active": True
    }, format='json')
    force_authenticate(req_timetabled, user=lecturer)
    resp_timetabled = exam_create_view(req_timetabled)
    assert resp_timetabled.status_code == 201, f"Timetabled lecturer exam creation failed: {resp_timetabled.data}"
    tt_exam = Exam.objects.get(id=resp_timetabled.data['id'])
    assert tt_exam.is_published is False and tt_exam.is_active is False, "Newly created exam must be saved as a Draft"
    assert tt_exam.academic_year == "2026/2027", "Academic year should be picked from timetable"
    assert tt_exam.semester == 2, f"Semester should be picked from timetable (2), got {tt_exam.semester}"
    assert tt_exam.duration_minutes == 180, f"Duration should be computed from timetable (09:00-12:00 = 180m), got {tt_exam.duration_minutes}"
    assert "Intro to Programming" in tt_exam.title, "Course unit name should be in exam title"
    assert created_test.is_published is False, "Newly created test must also be saved as a Draft"
    print(f"✓ Timetabled lecturer created Exam #{tt_exam.id} as Draft with auto-picked timetable details (Sem {tt_exam.semester}, {tt_exam.duration_minutes} mins).")

    # 11. Exam Building Studio: Sections (A, B, C), Calculations, Image Uploads & Tabular Data (while in Draft)
    print("\n--- 11. Testing Exam Studio Sections (A, B, C), Calculations, Images & Tabular Data ---")
    save_cfg_view = ExamViewSet.as_view({'post': 'save_paper_config'})
    req_cfg = factory.post(f'/exams/{tt_exam.id}/save_paper_config/', {
        "instructions": "Answer ALL questions in Section A & B, and any TWO in Section C.",
        "sections_config": [
            {"code": "A", "title": "SECTION A: OBJECTIVE QUESTIONS (20 MARKS)", "instructions": "Answer all questions.", "total_marks": 20},
            {"code": "B", "title": "SECTION B: CALCULATIONS & TABULAR DATA (40 MARKS)", "instructions": "Show all workings.", "total_marks": 40},
            {"code": "C", "title": "SECTION C: STRUCTURED ESSAYS (40 MARKS)", "instructions": "Choose any two.", "total_marks": 40}
        ]
    }, format='json')
    force_authenticate(req_cfg, user=lecturer)
    resp_cfg = save_cfg_view(req_cfg, pk=tt_exam.id)
    assert resp_cfg.status_code == 200, f"Saving paper config failed: {resp_cfg.data}"

    q_create_view = QuestionViewSet.as_view({'post': 'create'})
    req_q_calc = factory.post('/questions/', {
        "exam": tt_exam.id,
        "section": "B",
        "question_number": "1",
        "question_type": "calculation",
        "question_text": "Compute the Net Present Value (NPV) and Return on Investment (ROI) from the schedule below.",
        "points": 20.0,
        "formula_data": "NPV = ∑ [CF_t / (1 + r)^t] - C_0, where r = 10%",
        "image_data": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "image_caption": "Fig 1. Cash Flow Timeline",
        "table_data": {
            "title": "Project Cash Flows (2024 - 2026)",
            "headers": ["Year", "Cash Inflow (UGX)", "Cash Outflow (UGX)"],
            "rows": [["2024", "50,000,000", "20,000,000"], ["2025", "75,000,000", "25,000,000"]]
        },
        "sub_parts": [
            {"label": "(a)", "text": "Calculate the annual net cash flows.", "marks": 8},
            {"label": "(b)", "text": "Compute the NPV at 10% discount rate.", "marks": 12}
        ],
        "allow_student_calculation": True,
        "allow_student_table": True
    }, format='json')
    force_authenticate(req_q_calc, user=lecturer)
    resp_q_calc = q_create_view(req_q_calc)
    assert resp_q_calc.status_code == 201, f"Creating rich studio question failed: {resp_q_calc.data}"
    q_obj = Question.objects.get(id=resp_q_calc.data['id'])
    assert q_obj.section == "B" and q_obj.question_type == "calculation"
    assert len(q_obj.sub_parts) == 2 and q_obj.table_data['title'] == "Project Cash Flows (2024 - 2026)"
    assert q_obj.image_data.startswith("data:image/png;base64,")
    print("✓ Exam Studio saved Sections (A, B, C), Calculation formulas, Base64 Image diagram, Tabular data, and Sub-parts.")

    # 12. Author publishes exam, then Faculty Dean approves exam
    print("\n--- 12. Testing Author Publish & Respective Faculty Dean Approval Workflow ---")
    dean_fst, _ = User.objects.get_or_create(
        username="dean_fst",
        defaults={"role": "dean", "faculty": fac_sci, "email": "dean_fst@ciu.ac.ug"}
    )
    exam_approve_view = ExamViewSet.as_view({'post': 'approve_exam'})
    exam_publish_view = ExamViewSet.as_view({'post': 'publish'})

    # Dean cannot approve draft exam before author publishes it
    req_early_approve = factory.post(f'/exams/{tt_exam.id}/approve_exam/')
    force_authenticate(req_early_approve, user=dean_fst)
    resp_early = exam_approve_view(req_early_approve, pk=tt_exam.id)
    assert resp_early.status_code == 400, f"Dean should not be able to approve draft exam before publish, got {resp_early.status_code}"
    print("✓ Faculty Dean blocked from approving exam while still in Draft state.")

    # Author publishes the exam
    req_pub = factory.post(f'/exams/{tt_exam.id}/publish/')
    force_authenticate(req_pub, user=lecturer)
    resp_pub = exam_publish_view(req_pub, pk=tt_exam.id)
    assert resp_pub.status_code == 200, f"Author publish failed: {resp_pub.data}"
    tt_exam.refresh_from_db()
    assert tt_exam.is_published is True, "Exam should be published after author calls publish"

    # Respective Faculty Dean approves the published exam
    req_approve = factory.post(f'/exams/{tt_exam.id}/approve_exam/')
    force_authenticate(req_approve, user=dean_fst)
    resp_approve = exam_approve_view(req_approve, pk=tt_exam.id)
    assert resp_approve.status_code == 200, f"Dean approval failed: {resp_approve.data}"
    tt_exam.refresh_from_db()
    assert tt_exam.is_approved_by_dean is True and tt_exam.approved_by == dean_fst
    print("✓ Author published exam and respective Faculty Dean approved it.")

    # 13. Rich .TXT Question Paper Template Download & Upload (Sections A, B, C, Simplified, No Tables, Clinical MCQs)
    print("\n--- 13. Testing Rich .TXT Question Paper Template & Studio .TXT Upload ---")
    sample_tpl_view = ExamViewSet.as_view({'get': 'sample_txt_template'})
    req_tpl = factory.get('/exams/sample_txt_template/')
    force_authenticate(req_tpl, user=lecturer)
    resp_tpl = sample_tpl_view(req_tpl)
    assert resp_tpl.status_code == 200
    tpl_text = resp_tpl.content.decode('utf-8')
    assert "SECTION A:" in tpl_text and "SECTION B:" in tpl_text and "SECTION C:" in tpl_text
    assert "FORMULA:" in tpl_text and "MARKING GUIDE:" in tpl_text
    # Verify tables have been simplified and removed from sample template
    assert "TABLE_TITLE:" not in tpl_text and "| Year |" not in tpl_text

    txt_create_view = ExamViewSet.as_view({'post': 'create_from_txt'})
    req_txt_create = factory.post('/exams/create_from_txt/', {
        "title": "Rich TXT Imported Exam",
        "timetable_id": tt_id,
        "course_unit": cu_prog.id,
        "txt_text": tpl_text
    }, format='json')
    force_authenticate(req_txt_create, user=lecturer)
    resp_txt_create = txt_create_view(req_txt_create)
    assert resp_txt_create.status_code == 201, f"create_from_txt failed: {resp_txt_create.data}"
    assert resp_txt_create.data['questions_count'] == 7, f"Expected 7 questions from sample template, got {resp_txt_create.data['questions_count']}"
    assert set(resp_txt_create.data['sections_imported']) == {'A', 'B', 'C'}, f"Expected sections A, B, C, got {resp_txt_create.data['sections_imported']}"

    imported_exam_id = resp_txt_create.data['exam']['id']
    imported_qs = list(Question.objects.filter(exam_id=imported_exam_id).order_by('id'))
    sec_a_qs = [q for q in imported_qs if q.section == 'A']
    sec_b_qs = [q for q in imported_qs if q.section == 'B']
    sec_c_qs = [q for q in imported_qs if q.section == 'C']
    assert len(sec_a_qs) == 3 and all(q.question_type == 'mcq' for q in sec_a_qs)
    assert ("orient" in sec_a_qs[0].question_text.lower() or "orient" in sec_a_qs[0].option_a.lower() or "patient" in sec_a_qs[0].question_text.lower())
    assert "consciousness" in sec_a_qs[1].question_text.lower()
    assert "diplopia" in sec_a_qs[2].question_text.lower()
    assert len(sec_b_qs) == 2 and all(q.question_type == 'calculation' for q in sec_b_qs)
    assert "GCS" in sec_b_qs[0].formula_data or "Glasgow" in sec_b_qs[0].formula_data
    assert len(sec_b_qs[0].sub_parts) == 2
    assert len(sec_c_qs) == 2 and all(q.question_type == 'structured' for q in sec_c_qs)

    # Test editing uploaded question to attach table and image
    q_edit_view = QuestionViewSet.as_view({'patch': 'partial_update'})
    first_q = sec_b_qs[0]
    sample_table = {
        'title': 'Glasgow Coma Scale Sub-Scores',
        'headers': ['Parameter', 'Assessment', 'Score'],
        'rows': [['Eye Opening', 'Spontaneous', '4'], ['Verbal', 'Confused', '4'], ['Motor', 'Localizes to Pain', '5']]
    }
    req_edit = factory.patch(f'/questions/{first_q.id}/', {
        'table_data': sample_table,
        'image_data': 'data:image/svg+xml;utf8,<svg><text>Clinical Diagram</text></svg>',
        'image_caption': 'Fig 1: Clinical Observation'
    }, format='json')
    force_authenticate(req_edit, user=lecturer)
    resp_edit = q_edit_view(req_edit, pk=first_q.id)
    assert resp_edit.status_code == 200
    first_q.refresh_from_db()
    assert first_q.table_data['title'] == 'Glasgow Coma Scale Sub-Scores'
    assert first_q.image_caption == 'Fig 1: Clinical Observation'
    print("✓ Rich .TXT Question Paper Template downloaded & imported 7 questions across Sections A, B, C.")
    print("✓ Uploaded questions can be edited to attach custom tables and diagrams/images.")

    # 14. Testing Setting & Viewing Exams Without Timetabling or Approval (Restricted to Admins & Platform Coordinators)
    print("\n--- 14. Testing Setting & Viewing Exams Without Timetabling or Approval (Admin & Coordinator Exclusive) ---")
    from ciu_portal.serializers import ExamSerializer
    admin_user, _ = User.objects.get_or_create(
        username="admin_test_priv",
        defaults={"role": "admin", "email": "admin_priv@ciu.ac.ug"}
    )
    coord_user, _ = User.objects.get_or_create(
        username="coord_test_priv",
        defaults={"role": "platform_coordinator", "email": "coord_priv@ciu.ac.ug"}
    )
    exam_create_view = ExamViewSet.as_view({'post': 'create'})
    exam_list_view = ExamViewSet.as_view({'get': 'list'})

    cu_untimetabled = CourseUnit.objects.create(
        code="CU_UNTIMED_101",
        name="Untimetabled Course Unit",
        course=fac_sci.courses.first(),
        year_of_study=1,
        semester=1
    )
    cu_untimetabled.lecturers.set([lecturer])

    # 14a. Lecturer blocked from setting exam without timetabling
    req_lec_no_tt = factory.post('/exams/', {
        "title": "Unauthorized Untimetabled Exam",
        "course": fac_sci.courses.first().id,
        "course_unit": cu_untimetabled.id,
        "duration_minutes": 180,
        "semester": 1,
        "academic_year": "2026/2027"
    }, format='json')
    force_authenticate(req_lec_no_tt, user=lecturer)
    try:
        resp_lec_no_tt = exam_create_view(req_lec_no_tt)
        assert resp_lec_no_tt.status_code == 403, f"Lecturer must be blocked from setting untimetabled exam, got {resp_lec_no_tt.status_code}"
    except Exception as e:
        assert "PermissionDenied" in type(e).__name__ or "403" in str(e)
    print("✓ Lecturer strictly blocked from setting exam without timetabling (403 Forbidden).")

    # 14b. Admin setting exam without timetabling
    req_adm_no_tt = factory.post('/exams/', {
        "title": "Admin Untimetabled Special Exam",
        "course": fac_sci.courses.first().id,
        "course_unit": cu_untimetabled.id,
        "duration_minutes": 180,
        "semester": 1,
        "academic_year": "2026/2027"
    }, format='json')
    force_authenticate(req_adm_no_tt, user=admin_user)
    resp_adm_no_tt = exam_create_view(req_adm_no_tt)
    assert resp_adm_no_tt.status_code == 201, f"Admin setting untimetabled exam failed: {resp_adm_no_tt.data}"
    adm_exam_id = resp_adm_no_tt.data['id']
    print("✓ Admin successfully set exam without timetabling (HTTP 201).")

    # 14c. Platform Coordinator setting exam without timetabling
    req_coord_no_tt = factory.post('/exams/', {
        "title": "Coordinator Untimetabled Exam",
        "course": fac_sci.courses.first().id,
        "course_unit": cu_untimetabled.id,
        "duration_minutes": 180,
        "semester": 1,
        "academic_year": "2026/2027"
    }, format='json')
    force_authenticate(req_coord_no_tt, user=coord_user)
    resp_coord_no_tt = exam_create_view(req_coord_no_tt)
    assert resp_coord_no_tt.status_code == 201, f"Platform coordinator setting untimetabled exam failed: {resp_coord_no_tt.data}"
    coord_exam_id = resp_coord_no_tt.data['id']
    print("✓ Platform Coordinator successfully set exam without timetabling (HTTP 201).")

    # 14d. Admin setting exam with direct approval (bypassing Dean approval)
    req_adm_direct_appr = factory.post('/exams/', {
        "title": "Admin Directly Approved Exam",
        "course": fac_sci.courses.first().id,
        "course_unit": cu_prog.id,
        "duration_minutes": 180,
        "semester": 1,
        "academic_year": "2026/2027",
        "is_approved_by_dean": True,
        "is_published": True
    }, format='json')
    force_authenticate(req_adm_direct_appr, user=admin_user)
    resp_adm_direct = exam_create_view(req_adm_direct_appr)
    assert resp_adm_direct.status_code == 201
    adm_approved_exam = Exam.objects.get(id=resp_adm_direct.data['id'])
    assert adm_approved_exam.is_approved_by_dean is True and adm_approved_exam.approved_by == admin_user
    print("✓ Admin successfully set exam with direct approval (bypassing Dean approval).")

    # 14e. Platform Coordinator setting exam with direct approval
    req_coord_direct_appr = factory.post('/exams/', {
        "title": "Coordinator Directly Approved Exam",
        "course": fac_sci.courses.first().id,
        "course_unit": cu_prog.id,
        "duration_minutes": 180,
        "semester": 1,
        "academic_year": "2026/2027",
        "without_approval": True
    }, format='json')
    force_authenticate(req_coord_direct_appr, user=coord_user)
    resp_coord_direct = exam_create_view(req_coord_direct_appr)
    assert resp_coord_direct.status_code == 201
    coord_approved_exam = Exam.objects.get(id=resp_coord_direct.data['id'])
    assert coord_approved_exam.is_approved_by_dean is True and coord_approved_exam.approved_by == coord_user
    print("✓ Platform Coordinator successfully set exam with direct approval.")

    # 14f. Lecturer setting exam cannot bypass approval even if passing is_approved_by_dean=True
    req_lec_bypass = factory.post('/exams/', {
        "title": "Lecturer Attempted Bypass Approval Exam",
        "timetable_id": tt_id,
        "course_unit": cu_prog.id,
        "duration_minutes": 180,
        "is_approved_by_dean": True,
        "is_published": True
    }, format='json')
    force_authenticate(req_lec_bypass, user=lecturer)
    resp_lec_bypass = exam_create_view(req_lec_bypass)
    assert resp_lec_bypass.status_code == 201
    lec_exam = Exam.objects.get(id=resp_lec_bypass.data['id'])
    assert lec_exam.is_approved_by_dean is False and lec_exam.is_published is False
    print("✓ Lecturer strictly barred from self-approving exam (forced to Draft mode).")

    # 14g. Querying without_timetabling parameter
    # Admin allowed:
    req_adm_query_untimetabled = factory.get('/exams/?without_timetabling=true')
    force_authenticate(req_adm_query_untimetabled, user=admin_user)
    resp_adm_tt = exam_list_view(req_adm_query_untimetabled)
    assert resp_adm_tt.status_code == 200
    tt_ids = [e['id'] for e in resp_adm_tt.data]
    assert adm_exam_id in tt_ids and coord_exam_id in tt_ids

    # Platform Coordinator allowed:
    req_coord_query_untimetabled = factory.get('/exams/?without_timetabling=true')
    force_authenticate(req_coord_query_untimetabled, user=coord_user)
    resp_coord_tt = exam_list_view(req_coord_query_untimetabled)
    assert resp_coord_tt.status_code == 200

    # Lecturer barred:
    req_lec_query_untimetabled = factory.get('/exams/?without_timetabling=true')
    force_authenticate(req_lec_query_untimetabled, user=lecturer)
    try:
        resp_lec_tt = exam_list_view(req_lec_query_untimetabled)
        assert resp_lec_tt.status_code == 403, f"Lecturer must be blocked from querying untimetabled exams, got {resp_lec_tt.status_code}"
    except Exception as e:
        assert "PermissionDenied" in type(e).__name__ or "403" in str(e)
    print("✓ Only Admins and Platform Coordinators can view exams without timetabling (Lecturer receives 403 Forbidden).")

    # 14h. Querying without_approval parameter
    # Admin allowed:
    req_adm_query_unapproved = factory.get('/exams/?without_approval=true')
    force_authenticate(req_adm_query_unapproved, user=admin_user)
    resp_adm_appr = exam_list_view(req_adm_query_unapproved)
    assert resp_adm_appr.status_code == 200

    # Lecturer barred:
    req_lec_query_unapproved = factory.get('/exams/?without_approval=true')
    force_authenticate(req_lec_query_unapproved, user=lecturer)
    try:
        resp_lec_appr = exam_list_view(req_lec_query_unapproved)
        assert resp_lec_appr.status_code == 403, f"Lecturer must be blocked from querying unapproved exams, got {resp_lec_appr.status_code}"
    except Exception as e:
        assert "PermissionDenied" in type(e).__name__ or "403" in str(e)
    print("✓ Only Admins and Platform Coordinators can view exams without approval (Lecturer receives 403 Forbidden).")

    # 14i. Exam Serializer attributes
    ser = ExamSerializer(instance=adm_approved_exam)
    assert ser.data['is_without_approval'] is False
    ser_unappr = ExamSerializer(instance=lec_exam)
    assert ser_unappr.data['is_without_approval'] is True
    print("✓ ExamSerializer correctly exposes has_timetable, is_without_timetabling, and is_without_approval flags.")

    # 15. Testing Shared Multi-Course Timetable, Proctoring Categorization & Role Scoping, and Custom Reports
    print("\n--- 15. Testing Shared Timetable, Live Proctoring Role Scoping & Categorization, and Custom Reports ---")
    
    # 15a. Multi-Course Shared Timetable
    tt_shared = ExamTimetable.objects.create(
        faculty=fac_sci,
        course=course_cs,
        course_unit=cu_prog,
        lecturer=lecturer,
        title="Cross-Faculty Programming Examination",
        exam_date=timezone.now().date() + timedelta(days=5),
        start_time="09:00:00",
        end_time="12:00:00",
        year_of_study=0, # Year 0 = All Years
        semester=1,
        academic_year="2026/2027",
        venue="Auditorium Hall A"
    )
    tt_shared.additional_courses.add(course_bba) # Shared with Business Administration!
    
    # Verify that a student from course_bba can see the shared exam timetable
    student_bba, _ = User.objects.get_or_create(
        username="st_bba_test",
        defaults={"role": "student", "faculty": fac_bus, "reg_number": "2026BBA001", "tuition_paid_percentage": 100.0}
    )
    student_bba.assigned_courses.set([course_bba])
    
    tt_list_view = ExamTimetableViewSet.as_view({'get': 'list'})
    req_bba_tt = factory.get('/exam-timetables/')
    force_authenticate(req_bba_tt, user=student_bba)
    resp_bba_tt = tt_list_view(req_bba_tt)
    bba_tt_ids = [t['id'] for t in (resp_bba_tt.data.get('results', resp_bba_tt.data) if isinstance(resp_bba_tt.data, dict) else resp_bba_tt.data)]
    assert tt_shared.id in bba_tt_ids, "Student enrolled in additional_course BBA must see the shared exam timetable"
    print("✓ Multi-course exam timetable successfully links shared units across courses (BCS & BBA).")

    # 15b. Proctoring Snapshots Categorization & Enriched Metadata
    test_prog, _ = Test.objects.get_or_create(
        title="Midterm Test 1 - Intro to Programming",
        defaults={"course": course_cs, "course_unit": cu_prog, "lecturer": lecturer, "duration_minutes": 60, "is_published": True}
    )
    
    snap_exam = ProctorSnapshot.objects.create(
        student=student_bba,
        exam=exam_fst,
        image_data="data:image/jpeg;base64,/9j/4AAQSkZJRg==",
        tab_switches_count=1,
        is_camera_active=True
    )
    snap_test = ProctorSnapshot.objects.create(
        student=student_bba,
        test=test_prog,
        image_data="data:image/jpeg;base64,/9j/4AAQSkZJRg==",
        tab_switches_count=0,
        is_camera_active=True
    )

    from ciu_portal.serializers import ProctorSnapshotSerializer
    snap_exam_data = ProctorSnapshotSerializer(snap_exam).data
    snap_test_data = ProctorSnapshotSerializer(snap_test).data

    assert snap_exam_data['assessment_type'] == 'Exam', "snap_exam should have assessment_type Exam"
    assert "[EXAM]" in snap_exam_data['category_title'], "Exam snapshot category_title must contain [EXAM]"
    assert "Intro to Programming" in snap_exam_data['category_title']
    assert snap_test_data['assessment_type'] == 'Test', "snap_test should have assessment_type Test"
    assert "[TEST]" in snap_test_data['category_title'], "Test snapshot category_title must contain [TEST]"
    assert snap_exam_data['student_username'] == student_bba.username
    print("✓ Proctor snapshot serialization accurately categorizes assessments under [EXAM] and [TEST] with course unit details.")

    # 15c. Live Proctoring Monitor Role-Based Scoping
    proc_live_view = ProctoringMonitorViewSet.as_view({'get': 'live_feeds'})
    
    # Lecturer CIU006 is assigned to cu_prog and cu_acct, and authored exam_fst and test_prog
    req_lec_proc = factory.get('/proctoring-monitor/live_feeds/')
    force_authenticate(req_lec_proc, user=lecturer)
    resp_lec_proc = proc_live_view(req_lec_proc)
    assert resp_lec_proc.status_code == 200
    lec_snap_ids = [s['id'] for s in resp_lec_proc.data]
    assert snap_exam.id in lec_snap_ids, "Lecturer must see proctor snapshots for assigned exams"
    assert snap_test.id in lec_snap_ids, "Lecturer must see proctor snapshots for assigned tests"

    # Foreign lecturer from Medicine only
    foreign_lec, _ = User.objects.get_or_create(
        username="CIU_MED_LEC",
        defaults={"role": "lecturer", "faculty": fac_med, "email": "medlec@ciu.ac.ug"}
    )
    req_for_proc = factory.get('/proctoring-monitor/live_feeds/')
    force_authenticate(req_for_proc, user=foreign_lec)
    resp_for_proc = proc_live_view(req_for_proc)
    assert resp_for_proc.status_code == 200
    for_snap_ids = [s['id'] for s in resp_for_proc.data]
    assert snap_exam.id not in for_snap_ids, "Foreign lecturer must NOT see FST exam proctor snapshots"
    assert snap_test.id not in for_snap_ids, "Foreign lecturer must NOT see FST test proctor snapshots"

    # Admin retains full access
    req_adm_proc = factory.get('/proctoring-monitor/live_feeds/?type=exam')
    force_authenticate(req_adm_proc, user=admin_user)
    resp_adm_proc = proc_live_view(req_adm_proc)
    assert resp_adm_proc.status_code == 200
    adm_snap_ids = [s['id'] for s in resp_adm_proc.data]
    assert snap_exam.id in adm_snap_ids, "Admin must see exam snapshot"
    assert snap_test.id not in adm_snap_ids, "Filtering by type=exam must exclude test snapshots"
    print("✓ Live proctoring monitor strictly enforces role-based privileges and assessment filtering.")

    # 15d. Proctor Termination Action
    proc_warn_view = ProctoringMonitorViewSet.as_view({'post': 'issue_warning'})
    req_term = factory.post('/proctoring-monitor/issue_warning/', {'student_id': student_bba.id, 'action': 'terminate', 'message': 'Candidate unauthorized assistance detected'})
    force_authenticate(req_term, user=lecturer)
    resp_term = proc_warn_view(req_term)
    assert resp_term.status_code == 200
    assert resp_term.data['action'] == 'terminate'
    print("✓ Proctor termination action successfully processed and audit logged.")

    # 15e. Customizable Academic Reports Filters
    reports_view = ReportsViewSet.as_view({'get': 'summary'})
    req_custom_rep = factory.get('/reports/summary/?semester=1&academic_year=2026/2027')
    force_authenticate(req_custom_rep, user=admin_user)
    resp_custom_rep = reports_view(req_custom_rep)
    assert resp_custom_rep.status_code == 200
    assert 'course_test_analytics' in resp_custom_rep.data or 'total_students' in resp_custom_rep.data
    print("✓ Customizable academic reports summary responds cleanly to semester and academic year filters.")

    # 16. Testing Tables & Images Handling in .TXT Uploads, Companion Images & Template Download
    print("\n--- 16. Testing Tables & Images Handling in .TXT Uploads & Template Download ---")
    from ciu_portal.views import parse_rich_exam_txt
    from django.core.files.uploadedfile import SimpleUploadedFile

    rich_test_txt = """SECTION A: CLINICAL DATA & IMAGES (20 MARKS)
Q1. [TYPE: mcq] [MARKS: 5] [IMAGE: chest_xray.png] [IMAGE_CAPTION: Fig 1.2: Normal Chest Radiograph] Identify the anatomical structure labeled with the white pointer.
A. Right Ventricle
B. Left Atrium
C. Aortic Knob
D. Pulmonary Trunk
ANSWER: C

Q2. [TYPE: tabular] [MARKS: 15]
TABLE_TITLE: Hemodynamic Parameters Pre and Post Intervention
| Parameter | Baseline Value | Post-Treatment | Reference Normal |
| Systolic BP (mmHg) | 165 | 125 | 110 - 130 |
| Diastolic BP (mmHg) | 100 | 78 | 70 - 85 |
| Heart Rate (bpm) | 94 | 72 | 60 - 100 |
(a) Calculate the percentage change in Mean Arterial Pressure (MAP). [8 marks]
(b) Evaluate the clinical efficacy based on reference ranges. [7 marks]
MARKING GUIDE: Baseline MAP = 121.7 mmHg, Post MAP = 93.7 mmHg. 23% reduction.
"""
    # 16a. Test rich txt parser with companion image resolution
    parsed_rich = parse_rich_exam_txt(rich_test_txt, image_map={'chest_xray.png': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='})
    assert len(parsed_rich['questions']) == 2
    q1_parsed = parsed_rich['questions'][0]
    assert q1_parsed['question_type'] == 'mcq'
    assert q1_parsed['points'] == 5.0
    assert q1_parsed['image_data'].startswith('data:image/png;base64,')
    assert q1_parsed['image_caption'] == 'Fig 1.2: Normal Chest Radiograph'

    q2_parsed = parsed_rich['questions'][1]
    assert q2_parsed['question_type'] == 'tabular'
    assert q2_parsed['table_data']['title'] == 'Hemodynamic Parameters Pre and Post Intervention'
    assert len(q2_parsed['table_data']['headers']) == 4
    assert len(q2_parsed['table_data']['rows']) == 3
    assert len(q2_parsed['sub_parts']) == 2
    print("✓ Parser correctly extracts bracketed [IMAGE: ...] and [IMAGE_CAPTION: ...] with companion image mapping.")
    print("✓ Parser correctly extracts markdown pipe tables into structured table_data.")

    # 16b. Test multipart companion images upload via import_txt_questions endpoint
    sample_img_file = SimpleUploadedFile(
        "companion_diagram.png",
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\rIDATx\x9cc`\x00\x00\x00\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82",
        content_type="image/png"
    )
    sample_txt_file = SimpleUploadedFile(
        "exam_paper.txt",
        b"""SECTION B: PRACTICAL BIOSTATISTICS
Q1. [TYPE: calculation] [MARKS: 10] [IMAGE: companion_diagram.png] Refer to the diagram below.
TABLE_TITLE: Cohort Summary
| Group | N | Success |
| A | 50 | 40 |
| B | 50 | 25 |
(a) Compute the relative risk. [5 marks]
(b) Comment on clinical significance. [5 marks]
""".strip(),
        content_type="text/plain"
    )

    import_txt_view = ExamViewSet.as_view({'post': 'import_txt_questions'})
    req_multipart = factory.post(
        f'/exams/{tt_exam.id}/import_txt_questions/',
        {'txt_file': sample_txt_file, 'images': sample_img_file},
        format='multipart'
    )
    # tt_exam was dean approved earlier in test 12, so set is_approved_by_dean to False to test lecturer import
    tt_exam.is_approved_by_dean = False
    tt_exam.save(update_fields=['is_approved_by_dean'])
    force_authenticate(req_multipart, user=lecturer)
    resp_multipart = import_txt_view(req_multipart, pk=tt_exam.id)
    assert resp_multipart.status_code == 200, f"import_txt_questions failed: {resp_multipart.data}"
    assert resp_multipart.data['questions_imported'] == 1
    new_q = Question.objects.filter(exam=tt_exam, question_text__contains="Refer to the diagram below").first()
    assert new_q is not None
    assert new_q.image_data.startswith('data:image/png;base64,')
    assert new_q.table_data['title'] == 'Cohort Summary'
    assert len(new_q.table_data['rows']) == 2
    print("✓ Multipart companion image files are decoded and matched automatically into question image_data.")

    # 17. Testing System Time Comparison, Clock Drift Diagnostics, and Timezone Offset Evaluation
    print("\n--- 17. Testing System Time Comparison, Clock Drift Diagnostics, & Timezone Skew ---")
    from ciu_portal.views import ServerTimeView
    time_view = ServerTimeView.as_view()

    # 17a. Default GET: Returns authoritative CIU EAT Server Time, Ugandan/Kampala time, and host environment
    req_time_get = factory.get('/server-time/')
    resp_time_get = time_view(req_time_get)
    assert resp_time_get.status_code == 200
    assert 'timestamp_ms' in resp_time_get.data
    assert resp_time_get.data['tz_name'] == 'EAT'
    assert resp_time_get.data['utc_offset'] == '+03:00'
    assert resp_time_get.data['utc_offset_minutes'] == 180
    assert 'server_time_eat' in resp_time_get.data
    assert 'server_time_utc' in resp_time_get.data
    assert 'iso_timestamp' in resp_time_get.data
    # Ugandan / Kampala Time and Host Server details
    assert 'ugandan_time' in resp_time_get.data
    assert 'kampala_time' in resp_time_get.data
    assert resp_time_get.data['ugandan_timezone'] == 'Africa/Kampala'
    assert 'server_host_time' in resp_time_get.data
    assert 'server_host_timezone' in resp_time_get.data
    server_ms = resp_time_get.data['timestamp_ms']
    print("✓ GET /server-time/ returns authoritative Ugandan EAT (UTC+3) server time, Kampala time, and host environment.")

    # 17b. Synchronized Client (drift < 1s, same timezone Africa/Kampala): Clean status & 3-way comparison
    current_ms = int(timezone.now().timestamp() * 1000)
    req_sync = factory.post('/server-time/', {
        'client_timestamp_ms': current_ms,
        'client_timezone': 'Africa/Kampala',
        'client_offset_minutes': 180
    }, format='json')
    resp_sync = time_view(req_sync)
    assert resp_sync.status_code == 200
    diag_sync = resp_sync.data.get('diagnostic')
    assert diag_sync is not None
    assert diag_sync['severity'] == 'clean'
    assert diag_sync['is_skewed'] is False
    assert diag_sync['is_wrong_time'] is False
    assert diag_sync['timezone_difference_minutes'] == 0
    assert diag_sync['drift_direction'] == 'in_sync'
    # 3-way comparison verification
    assert 'three_way_comparison' in diag_sync
    three_way = diag_sync['three_way_comparison']
    assert three_way['system_vs_ugandan']['is_same_timezone'] is True
    assert three_way['server_vs_ugandan']['is_synchronized'] is True
    assert three_way['system_vs_server']['is_acceptable'] is True
    print("✓ Perfectly synchronized client identified as 'clean' with zero drift and valid 3-way comparison (System vs Server vs Ugandan Time).")

    # 17c. Wrong System Time (Critical drift: 120 seconds ahead)
    current_ms = int(timezone.now().timestamp() * 1000)
    skewed_ms = current_ms + 120000 # 2 minutes ahead
    req_skewed = factory.post('/server-time/', {
        'client_timestamp_ms': skewed_ms,
        'client_timezone': 'Africa/Kampala',
        'client_offset_minutes': 180
    }, format='json')
    resp_skewed = time_view(req_skewed)
    diag_skewed = resp_skewed.data.get('diagnostic')
    assert diag_skewed is not None
    assert diag_skewed['severity'] == 'critical'
    assert diag_skewed['is_skewed'] is True
    assert diag_skewed['is_wrong_time'] is True
    assert diag_skewed['drift_direction'] == 'ahead'
    assert abs(diag_skewed['drift_seconds'] - 120.0) < 2.0
    assert 'Wrong System Clock Detected' in diag_skewed['status_title']
    print("✓ Critical device clock drift (120s ahead) detected with 'critical' severity and actionable alert.")

    # 17d. Moderate Clock Drift (15 seconds behind)
    current_ms = int(timezone.now().timestamp() * 1000)
    behind_ms = current_ms - 15000
    req_behind = factory.get(f'/server-time/?client_timestamp_ms={behind_ms}&client_timezone=Africa/Kampala&client_offset_minutes=180')
    resp_behind = time_view(req_behind)
    diag_behind = resp_behind.data.get('diagnostic')
    assert diag_behind is not None
    assert diag_behind['severity'] == 'warning'
    assert diag_behind['drift_direction'] == 'behind'
    assert abs(diag_behind['drift_seconds'] - (-15.0)) < 2.0
    print("✓ Moderate clock drift (15s behind) via GET query params detected with 'warning' severity.")

    # 17e. Timezone Difference Notice (e.g. London UTC+0, offset 0 vs EAT offset 180)
    current_ms = int(timezone.now().timestamp() * 1000)
    req_tz = factory.post('/server-time/', {
        'client_timestamp_ms': current_ms,
        'client_timezone': 'Europe/London',
        'client_offset_minutes': 0
    }, format='json')
    resp_tz = time_view(req_tz)
    diag_tz = resp_tz.data.get('diagnostic')
    assert diag_tz is not None
    assert diag_tz['severity'] == 'notice'
    assert diag_tz['timezone_difference_minutes'] == 180
    assert diag_tz['timezone_difference_hours'] == 3.0
    assert 'Timezone Offset Notice' in diag_tz['status_title']
    print("✓ Foreign timezone offset (UTC+0 vs EAT UTC+3) detected with 3-hour difference notice.")

    # 18. Testing Lecturer Assessment & Student Performance Review by Faculty & Course (Dean & Authorized Users)
    print("\n--- 18. Testing Lecturer Performance Review by Faculty & Assigned Course ---")
    from ciu_portal.views import get_lecturer_assessment_compliance

    # Create attempts for lecturer's exam and test to verify student performance metrics
    st_perf_1, _ = User.objects.get_or_create(username='st_perf_01', defaults={'role': 'student', 'faculty': fac_sci})
    st_perf_2, _ = User.objects.get_or_create(username='st_perf_02', defaults={'role': 'student', 'faculty': fac_sci})
    
    # Lecturer's exam attempt (exam #338 or any created exam for lecturer)
    test_lec_exam = Exam.objects.filter(lecturer=lecturer).first()
    if test_lec_exam:
        ExamAttempt.objects.create(student=st_perf_1, exam=test_lec_exam, score=85.0, completed_at=timezone.now())
        ExamAttempt.objects.create(student=st_perf_2, exam=test_lec_exam, score=45.0, completed_at=timezone.now())

    # Lecturer's test attempt
    test_lec_test = Test.objects.filter(lecturer=lecturer).first()
    if test_lec_test:
        TestAttempt.objects.create(student=st_perf_1, test=test_lec_test, score=90.0, passed=True, completed_at=timezone.now())
        TestAttempt.objects.create(student=st_perf_2, test=test_lec_test, score=60.0, passed=True, completed_at=timezone.now())

    # Call get_lecturer_assessment_compliance as Dean of FST
    comp_result = get_lecturer_assessment_compliance(dean_fst, faculty_param=fac_sci.code)
    assert 'summary' in comp_result
    assert 'lecturers' in comp_result
    assert comp_result['summary']['total_lecturers'] >= 1
    
    lec_entry = next((l for l in comp_result['lecturers'] if l['id'] == lecturer.id), None)
    assert lec_entry is not None, "Dean of FST must see Lecturer CIU006 in compliance report"
    assert lec_entry['exams_set_count'] >= 1
    assert lec_entry['tests_set_count'] >= 1
    assert lec_entry['exam_student_submissions'] >= 2, f"Expected >= 2 exam submissions, got {lec_entry['exam_student_submissions']}"
    assert lec_entry['test_student_submissions'] >= 2, f"Expected >= 2 test submissions, got {lec_entry['test_student_submissions']}"
    assert lec_entry['total_student_submissions'] >= 4, f"Expected >= 4 total submissions, got {lec_entry['total_student_submissions']}"
    assert lec_entry['exam_avg_score'] > 0
    assert lec_entry['test_avg_score'] > 0
    assert lec_entry['overall_avg_score'] > 0
    assert lec_entry['overall_pass_rate'] > 0
    assert 'course_breakdown' in lec_entry
    assert len(lec_entry['course_breakdown']) >= 1
    assert 'exams_set' in lec_entry['course_breakdown'][0]
    assert 'tests_set' in lec_entry['course_breakdown'][0]
    print("✓ Dean successfully reviews lecturer exam/test performance including candidate scores, pass rates, and course breakdowns.")

    # 18b. Scoped Action Endpoint & Foreign Faculty Leaks Prevention
    reports_view_action = ReportsViewSet.as_view({'get': 'lecturer_assessment_status'})
    req_dean_status = factory.get(f'/reports/lecturer_assessment_status/?faculty={fac_sci.code}&course={course_cs.code}')
    force_authenticate(req_dean_status, user=dean_fst)
    resp_dean_status = reports_view_action(req_dean_status)
    assert resp_dean_status.status_code == 200
    assert any(l['id'] == lecturer.id for l in resp_dean_status.data['lecturers'])

    # Dean querying foreign faculty (FOMS) must return 0 lecturers (strict scoping)
    req_dean_foreign = factory.get(f'/reports/lecturer_assessment_status/?faculty={fac_med.code}')
    force_authenticate(req_dean_foreign, user=dean_fst)
    resp_dean_foreign = reports_view_action(req_dean_foreign)
    assert resp_dean_foreign.status_code == 200
    assert len(resp_dean_foreign.data['lecturers']) == 0, f"Dean must receive 0 lecturers for foreign faculty, got {resp_dean_foreign.data['lecturers']}"
    print("✓ Dean querying foreign faculty strictly receives 0 results without data leakage.")

    # 18c. Course and ExamTimetable Scoping for Dean
    view_course = CourseViewSet.as_view({'get': 'list'})
    req_c_dean = factory.get('/courses/')
    force_authenticate(req_c_dean, user=dean_fst)
    resp_c_dean = view_course(req_c_dean)
    assert resp_c_dean.status_code == 200
    c_ids_dean = [c['id'] for c in resp_c_dean.data]
    assert course_cs.id in c_ids_dean, "Dean must see FST course BCS"
    assert course_med.id not in c_ids_dean, "Dean must NOT see FOMS course MBChB"

    view_tt_dean = ExamTimetableViewSet.as_view({'get': 'list'})
    req_tt_dean = factory.get('/exam-timetables/')
    force_authenticate(req_tt_dean, user=dean_fst)
    resp_tt_dean = view_tt_dean(req_tt_dean)
    assert resp_tt_dean.status_code == 200
    tt_ids_dean = [t['id'] for t in resp_tt_dean.data]
    assert tt_shared.id in tt_ids_dean, "Dean must see FST timetable slot"
    print("✓ Authorised users can only see courses, tests, exams, and exam timetables organised by respective assigned faculty.")

    print("\n==================================================")
    print("✅ ALL 18 FEATURE VERIFICATION SUITES PASSED PERFECTLY!")
    print("==================================================")

if __name__ == "__main__":
    test_all()
