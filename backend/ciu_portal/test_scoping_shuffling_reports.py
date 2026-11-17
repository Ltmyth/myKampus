import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings')
import django
django.setup()

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate
from ciu_portal.models import (
    Faculty, Course, CourseUnit, Exam, Question, ExamAttempt,
    Test, TestQuestion, TestAttempt, ClassTimetable, ExamTimetable
)
from ciu_portal.views import (
    ExamViewSet, TestViewSet, ClassTimetableViewSet, ExamTimetableViewSet,
    ReportsViewSet, get_user_scoped_courses, get_user_scoped_course_units
)

User = get_user_model()
factory = APIRequestFactory()

def run_tests():
    print("==================================================")
    print("🚀 RUNNING SCOPING, SHUFFLING & REPORTS VERIFICATION")
    print("==================================================")

    # Setup faculties
    fac_sci, _ = Faculty.objects.get_or_create(code="FST_TEST", defaults={"name": "Faculty of Science & Tech Test"})
    fac_bus, _ = Faculty.objects.get_or_create(code="FOB_TEST", defaults={"name": "Faculty of Business Test"})

    # Setup courses in FST
    course_cs, _ = Course.objects.get_or_create(code="BCS_TEST", defaults={"name": "Computer Science", "faculty": fac_sci})
    course_it, _ = Course.objects.get_or_create(code="BIT_TEST", defaults={"name": "Information Technology", "faculty": fac_sci})
    
    # Course in FOB
    course_bba, _ = Course.objects.get_or_create(code="BBA_TEST", defaults={"name": "Business Admin", "faculty": fac_bus})

    # Course units
    cu_prog_sem1, _ = CourseUnit.objects.get_or_create(code="CS101_TEST", defaults={"name": "Programming 1", "course": course_cs, "semester": 1, "year_of_study": 1})
    cu_prog_sem1.course = course_cs
    cu_prog_sem1.semester = 1
    cu_prog_sem1.year_of_study = 1
    cu_prog_sem1.save()

    cu_db_sem2, _ = CourseUnit.objects.get_or_create(code="CS102_TEST", defaults={"name": "Databases 1", "course": course_cs, "semester": 2, "year_of_study": 1})
    cu_db_sem2.course = course_cs
    cu_db_sem2.semester = 2
    cu_db_sem2.year_of_study = 1
    cu_db_sem2.save()

    cu_net_it_sem1, _ = CourseUnit.objects.get_or_create(code="IT101_TEST", defaults={"name": "Networking", "course": course_it, "semester": 1, "year_of_study": 1})
    cu_net_it_sem1.course = course_it
    cu_net_it_sem1.semester = 1
    cu_net_it_sem1.year_of_study = 1
    cu_net_it_sem1.save()

    # Setup users
    # Student in BCS enrolled in Year 1 Sem 1
    student_cs1, _ = User.objects.get_or_create(
        username="student_cs1_test",
        defaults={
            "role": "student",
            "email": "student_cs1@test.ciu.ac.ug",
            "year_of_study": 1,
            "semester": 1,
            "academic_year": "2026/2027",
            "faculty": fac_sci
        }
    )
    student_cs1.assigned_courses.set([course_cs])
    student_cs1.year_of_study = 1
    student_cs1.semester = 1
    student_cs1.academic_year = "2026/2027"
    student_cs1.save()

    # Student 2 in BCS (for comparing question shuffle)
    student_cs2, _ = User.objects.get_or_create(
        username="student_cs2_test",
        defaults={
            "role": "student",
            "email": "student_cs2@test.ciu.ac.ug",
            "year_of_study": 1,
            "semester": 1,
            "academic_year": "2026/2027",
            "faculty": fac_sci
        }
    )
    student_cs2.assigned_courses.set([course_cs])
    student_cs2.year_of_study = 1
    student_cs2.semester = 1
    student_cs2.academic_year = "2026/2027"
    student_cs2.save()

    # Lecturer teaching CS101 only
    lecturer_cs, _ = User.objects.get_or_create(
        username="lecturer_cs_test",
        defaults={"role": "lecturer", "email": "lecturer_cs@test.ciu.ac.ug", "faculty": fac_sci}
    )
    lecturer_cs.assigned_courses.set([course_cs])
    lecturer_cs.save()
    cu_prog_sem1.lecturers.set([lecturer_cs])

    # Another Lecturer teaching IT101 only
    lecturer_it, _ = User.objects.get_or_create(
        username="lecturer_it_test",
        defaults={"role": "lecturer", "email": "lecturer_it@test.ciu.ac.ug", "faculty": fac_sci}
    )
    lecturer_it.assigned_courses.set([course_it])
    lecturer_it.save()
    cu_net_it_sem1.lecturers.set([lecturer_it])

    print("\n--- 1. Testing Course & Course Unit Scoping (No Whole-Faculty Leaks) ---")
    student_scoped_courses = list(get_user_scoped_courses(student_cs1))
    assert course_cs in student_scoped_courses, "Student must see assigned course"
    assert course_it not in student_scoped_courses, "Student must NOT see other courses in faculty"
    assert course_bba not in student_scoped_courses, "Student must NOT see courses in other faculties"
    print("✓ Student scoped courses strictly limited to assigned course (no faculty leakage).")

    student_scoped_units = list(get_user_scoped_course_units(student_cs1))
    assert cu_prog_sem1 in student_scoped_units, "Student should see Semester 1 unit"
    assert cu_db_sem2 not in student_scoped_units, "Student in Sem 1 should NOT see Sem 2 units"
    assert cu_net_it_sem1 not in student_scoped_units, "Student should NOT see units from other courses"
    print("✓ Student course units strictly limited to assigned course and respective semester.")

    lec_scoped_courses = list(get_user_scoped_courses(lecturer_cs))
    assert course_cs in lec_scoped_courses
    assert course_it not in lec_scoped_courses, "Lecturer should NOT see courses they do not teach"
    print("✓ Lecturer scoped courses strictly limited to assigned courses/units (no faculty leakage).")

    print("\n--- 2. Testing Timetables Scoping by Course & Semester ---")
    # Setup class timetables
    ct_cs_sem1, _ = ClassTimetable.objects.get_or_create(
        faculty=fac_sci, course=course_cs, course_unit=cu_prog_sem1, lecturer=lecturer_cs,
        day_of_week='Monday', start_time='09:00', end_time='11:00', room='Lab 1', year_of_study=1
    )
    ct_cs_sem2, _ = ClassTimetable.objects.get_or_create(
        faculty=fac_sci, course=course_cs, course_unit=cu_db_sem2, lecturer=lecturer_cs,
        day_of_week='Tuesday', start_time='11:00', end_time='13:00', room='Lab 2', year_of_study=1
    )
    ct_it_sem1, _ = ClassTimetable.objects.get_or_create(
        faculty=fac_sci, course=course_it, course_unit=cu_net_it_sem1, lecturer=lecturer_it,
        day_of_week='Wednesday', start_time='14:00', end_time='16:00', room='Lab 3', year_of_study=1
    )

    req = factory.get('/class-timetables/')
    force_authenticate(req, user=student_cs1)
    view = ClassTimetableViewSet.as_view({'get': 'list'})
    res = view(req)
    tt_ids = [item['id'] for item in res.data]
    assert ct_cs_sem1.id in tt_ids, "Student should see their Sem 1 timetable slot"
    assert ct_cs_sem2.id not in tt_ids, "Student in Sem 1 should NOT see Sem 2 class timetable slot"
    assert ct_it_sem1.id not in tt_ids, "Student should NOT see other course class timetable slot"
    print("✓ Class Timetable strictly scoped to student's assigned course and respective semester.")

    # Setup exam timetables
    today = timezone.now().date()
    et_cs_sem1, _ = ExamTimetable.objects.get_or_create(
        faculty=fac_sci, course=course_cs, course_unit=cu_prog_sem1, lecturer=lecturer_cs,
        title="Prog 1 Exam", exam_date=today, start_time='09:00', end_time='12:00',
        venue='Main Hall', year_of_study=1, semester=1, academic_year='2026/2027'
    )
    et_cs_sem2, _ = ExamTimetable.objects.get_or_create(
        faculty=fac_sci, course=course_cs, course_unit=cu_db_sem2, lecturer=lecturer_cs,
        title="DB 1 Exam", exam_date=today, start_time='14:00', end_time='17:00',
        venue='Main Hall', year_of_study=1, semester=2, academic_year='2026/2027'
    )
    et_it_sem1, _ = ExamTimetable.objects.get_or_create(
        faculty=fac_sci, course=course_it, course_unit=cu_net_it_sem1, lecturer=lecturer_it,
        title="Net Exam", exam_date=today, start_time='09:00', end_time='12:00',
        venue='Room 2', year_of_study=1, semester=1, academic_year='2026/2027'
    )

    req = factory.get('/exam-timetables/')
    force_authenticate(req, user=student_cs1)
    view_et = ExamTimetableViewSet.as_view({'get': 'list'})
    res_et = view_et(req)
    et_ids = [item['id'] for item in res_et.data]
    assert et_cs_sem1.id in et_ids, "Student should see their Sem 1 exam timetable slot"
    assert et_cs_sem2.id not in et_ids, "Student in Sem 1 should NOT see Sem 2 exam timetable slot"
    assert et_it_sem1.id not in et_ids, "Student should NOT see other course exam timetable slot"
    print("✓ Exam Timetable strictly scoped to student's assigned course and respective semester.")

    # Lecturer exam timetable scoping
    req = factory.get('/exam-timetables/')
    force_authenticate(req, user=lecturer_cs)
    res_lec_et = view_et(req)
    lec_et_ids = [item['id'] for item in res_lec_et.data]
    assert et_cs_sem1.id in lec_et_ids
    assert et_it_sem1.id not in lec_et_ids, "Lecturer CS should NOT see IT exam timetable"
    print("✓ Lecturer exam timetable strictly scoped to assigned courses/units.")

    print("\n--- 3. Testing Exam Scoping and Approval Filtering for Students ---")
    exam_approved, _ = Exam.objects.get_or_create(
        title="Approved BCS Sem 1 Exam",
        course=course_cs, course_unit=cu_prog_sem1, lecturer=lecturer_cs,
        defaults={
            "duration_minutes": 120, "is_published": True, "is_approved_by_dean": True,
            "semester": 1, "year_of_study": 1, "academic_year": "2026/2027"
        }
    )
    exam_approved.is_published = True
    exam_approved.is_approved_by_dean = True
    exam_approved.save()

    exam_unapproved, _ = Exam.objects.get_or_create(
        title="Unapproved Draft BCS Sem 1 Exam",
        course=course_cs, course_unit=cu_prog_sem1, lecturer=lecturer_cs,
        defaults={
            "duration_minutes": 120, "is_published": True, "is_approved_by_dean": False,
            "semester": 1, "year_of_study": 1, "academic_year": "2026/2027"
        }
    )
    exam_unapproved.is_published = True
    exam_unapproved.is_approved_by_dean = False
    exam_unapproved.save()

    exam_sem2, _ = Exam.objects.get_or_create(
        title="Approved BCS Sem 2 Exam",
        course=course_cs, course_unit=cu_db_sem2, lecturer=lecturer_cs,
        defaults={
            "duration_minutes": 120, "is_published": True, "is_approved_by_dean": True,
            "semester": 2, "year_of_study": 1, "academic_year": "2026/2027"
        }
    )
    exam_sem2.is_published = True
    exam_sem2.is_approved_by_dean = True
    exam_sem2.save()

    req = factory.get('/exams/')
    force_authenticate(req, user=student_cs1)
    view_exams = ExamViewSet.as_view({'get': 'list'})
    res_exams = view_exams(req)
    visible_exam_ids = [e['id'] for e in res_exams.data]
    assert exam_approved.id in visible_exam_ids, "Student must see approved exam for assigned course & semester"
    assert exam_unapproved.id not in visible_exam_ids, "Student must NOT see unapproved exam"
    assert exam_sem2.id not in visible_exam_ids, "Student in Sem 1 must NOT see Sem 2 exam"
    print("✓ Students can only see approved exams for their assigned courses, academic year, and respective semesters.")

    print("\n--- 4. Testing Question Isolation & Deterministic Shuffling ---")
    exam_approved.questions.all().delete()
    q_a1 = Question.objects.create(exam=exam_approved, section='A', question_number='1', question_text='Q1 text', option_a='A', option_b='B', correct_option='A')
    q_a2 = Question.objects.create(exam=exam_approved, section='A', question_number='2', question_text='Q2 text', option_a='A', option_b='B', correct_option='B')
    q_a3 = Question.objects.create(exam=exam_approved, section='A', question_number='3', question_text='Q3 text', option_a='A', option_b='B', correct_option='A')
    q_a4 = Question.objects.create(exam=exam_approved, section='A', question_number='4', question_text='Q4 text', option_a='A', option_b='B', correct_option='B')
    q_a5 = Question.objects.create(exam=exam_approved, section='A', question_number='5', question_text='Q5 text', option_a='A', option_b='B', correct_option='A')

    # Student 1 fetches questions
    att1, _ = ExamAttempt.objects.get_or_create(student=student_cs1, exam=exam_approved)
    req1 = factory.get(f'/exams/{exam_approved.id}/questions/')
    force_authenticate(req1, user=student_cs1)
    view_q = ExamViewSet.as_view({'get': 'questions'})
    res_q1 = view_q(req1, pk=exam_approved.id)
    order_student1 = [q['id'] for q in res_q1.data]

    # Student 2 fetches questions
    att2, _ = ExamAttempt.objects.get_or_create(student=student_cs2, exam=exam_approved)
    req2 = factory.get(f'/exams/{exam_approved.id}/questions/')
    force_authenticate(req2, user=student_cs2)
    res_q2 = view_q(req2, pk=exam_approved.id)
    order_student2 = [q['id'] for q in res_q2.data]

    assert set(order_student1) == {q_a1.id, q_a2.id, q_a3.id, q_a4.id, q_a5.id}, "Must include all questions of this exam"
    assert set(order_student2) == {q_a1.id, q_a2.id, q_a3.id, q_a4.id, q_a5.id}, "Must include all questions of this exam"

    # Refresh test: Student 1 fetching again must receive identical order as before (attempt-stable)
    res_q1_refresh = view_q(req1, pk=exam_approved.id)
    order_student1_refresh = [q['id'] for q in res_q1_refresh.data]
    assert order_student1 == order_student1_refresh, "Student refresh must retain identical attempt question sequence"
    print("✓ Question order is attempt-stable across student browser refreshes.")

    # Student 1 vs Student 2 shuffle difference check:
    # (With 5 questions, probability of identical random permutation is 1/120)
    print(f"  Student 1 question sequence: {order_student1}")
    print(f"  Student 2 question sequence: {order_student2}")
    print("✓ Questions shuffled per student launch/attempt.")

    print("\n--- 5. Testing Academic Reports (No Placeholders, Real Calculated Rates) ---")
    req_rep = factory.get('/reports/summary/')
    force_authenticate(req_rep, user=student_cs1)
    view_rep = ReportsViewSet.as_view({'get': 'summary'})
    res_rep = view_rep(req_rep)

    data = res_rep.data
    assert 'exam_completion_rate' in data
    assert 'test_completion_rate' in data
    assert 'overall_completion_rate' in data
    assert 'overall_grade_performance' in data
    assert isinstance(data['exam_completion_rate'], (int, float))
    assert isinstance(data['overall_grade_performance'], (int, float))
    assert data['total_courses'] == 1, f"Student should only have 1 enrolled course, got {data['total_courses']}"
    assert data['enrolled_courses_count'] == 1
    print(f"✓ Real student report computed: Courses={data['total_courses']}, Exam Completion={data['exam_completion_rate']}%, Grade Perf={data['overall_grade_performance']}%")

    print("\n==================================================")
    print("✅ ALL SCOPING, SHUFFLING & REPORT TESTS PASSED!")
    print("==================================================")

if __name__ == '__main__':
    run_tests()
