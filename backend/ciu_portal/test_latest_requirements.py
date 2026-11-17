import os
import sys
import django
from datetime import timedelta

# Set up Django environment
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings')
django.setup()

from django.utils import timezone
from django.contrib.auth import get_user_model
from rest_framework.test import APIRequestFactory, force_authenticate
from ciu_portal.models import (
    Faculty, Course, CourseUnit, Exam, Test, ClassTimetable, ExamTimetable,
    ExamAttempt, TestAttempt, ProctorSnapshot, ProctoringSetting, Question
)
from ciu_portal.views import (
    ClassTimetableViewSet, ExamTimetableViewSet, ExamViewSet, TestViewSet,
    ExamAttemptViewSet, TestAttemptViewSet, ProctoringMonitorViewSet, ProctoringSettingViewSet,
    cleanup_expired_proctor_snapshots
)

User = get_user_model()

def run_tests():
    print("==================================================")
    print("🚀 RUNNING LATEST REQUIREMENTS VERIFICATION SUITE")
    print("==================================================")
    factory = APIRequestFactory()

    # 1. Setup sample users & institutional structure
    admin_user, _ = User.objects.get_or_create(username='test_admin', defaults={'role': 'admin', 'email': 'admin@ciu.ac.ug'})
    dean_user, _ = User.objects.get_or_create(username='test_dean', defaults={'role': 'dean', 'email': 'dean@ciu.ac.ug'})
    lecturer_user, _ = User.objects.get_or_create(username='test_lec', defaults={'role': 'lecturer', 'email': 'lec@ciu.ac.ug'})
    student_user, _ = User.objects.get_or_create(username='test_stud', defaults={'role': 'student', 'email': 'stud@ciu.ac.ug'})

    faculty_a, _ = Faculty.objects.get_or_create(code='FST', defaults={'name': 'Faculty of Science & Technology', 'dean': dean_user})
    faculty_b, _ = Faculty.objects.get_or_create(code='FBM', defaults={'name': 'Faculty of Business & Management'})

    course_a, _ = Course.objects.get_or_create(code='BIT', defaults={'name': 'Bachelor of IT', 'faculty': faculty_a})
    course_b, _ = Course.objects.get_or_create(code='BBA', defaults={'name': 'Bachelor of Business Admin', 'faculty': faculty_b})

    unit_a1, _ = CourseUnit.objects.get_or_create(code='BIT101', defaults={'name': 'Networking Basics', 'course': course_a})
    unit_b1, _ = CourseUnit.objects.get_or_create(code='BBA101', defaults={'name': 'Principles of Management', 'course': course_b})

    student_user.course = course_a
    student_user.faculty = faculty_a
    student_user.save()

    print("\n--- 1. Testing Class & Exam Timetables Filtering by Faculty, Course, Academic Year ---")
    ct1, _ = ClassTimetable.objects.get_or_create(
        faculty=faculty_a, course=course_a, course_unit=unit_a1, lecturer=lecturer_user,
        day_of_week='Monday', start_time='09:00', end_time='11:00',
        defaults={'room': 'Lab 1', 'academic_year': '2026/2027'}
    )
    ct2, _ = ClassTimetable.objects.get_or_create(
        faculty=faculty_b, course=course_b, course_unit=unit_b1, lecturer=lecturer_user,
        day_of_week='Tuesday', start_time='11:00', end_time='13:00',
        defaults={'room': 'Hall A', 'academic_year': '2025/2026'}
    )

    # Filter Class Timetable by faculty
    req = factory.get(f'/class-timetables/?faculty={faculty_a.id}')
    force_authenticate(req, user=admin_user)
    view = ClassTimetableViewSet.as_view({'get': 'list'})
    res = view(req)
    assert res.status_code == 200
    ids = [item['id'] for item in res.data]
    assert ct1.id in ids and ct2.id not in ids, f"Faculty filter failed: {ids}"
    print("✓ Class Timetable correctly filtered by faculty.")

    # Filter Class Timetable by course
    req = factory.get(f'/class-timetables/?course={course_a.id}')
    force_authenticate(req, user=admin_user)
    res = view(req)
    ids = [item['id'] for item in res.data]
    assert ct1.id in ids and ct2.id not in ids, f"Course filter failed: {ids}"
    print("✓ Class Timetable correctly filtered by course.")

    # Filter Class Timetable by academic_year
    req = factory.get('/class-timetables/?academic_year=2026/2027')
    force_authenticate(req, user=admin_user)
    res = view(req)
    ids = [item['id'] for item in res.data]
    assert ct1.id in ids and ct2.id not in ids, f"Academic year filter failed: {ids}"
    print("✓ Class Timetable correctly filtered by academic year.")

    # Filter Exam Timetable
    lecturer_user2, _ = User.objects.get_or_create(username='test_lec2', defaults={'role': 'lecturer', 'email': 'lec2@ciu.ac.ug'})
    ett1, _ = ExamTimetable.objects.get_or_create(
        faculty=faculty_a, title='BIT101 Final Exam', course=course_a, course_unit=unit_a1, lecturer=lecturer_user, exam_date='2026-12-10',
        start_time='09:00', end_time='12:00', venue='Lab 1', academic_year='2026/2027'
    )
    ett2, _ = ExamTimetable.objects.get_or_create(
        faculty=faculty_b, title='BBA101 Final Exam', course=course_b, course_unit=unit_b1, lecturer=lecturer_user2, exam_date='2026-12-11',
        start_time='14:00', end_time='17:00', venue='Hall B', academic_year='2025/2026'
    )
    req = factory.get(f'/exam-timetables/?faculty={faculty_a.id}&academic_year=2026/2027')
    force_authenticate(req, user=admin_user)
    view_ett = ExamTimetableViewSet.as_view({'get': 'list'})
    res_ett = view_ett(req)
    assert res_ett.status_code == 200
    ett_ids = [item['id'] for item in res_ett.data]
    assert ett1.id in ett_ids and ett2.id not in ett_ids, f"Exam Timetable filter failed: {ett_ids}"
    print("✓ Exam Timetable correctly filtered by faculty and academic year.")

    # Filter Exam Timetable by Lecturer
    req = factory.get(f'/exam-timetables/?lecturer={lecturer_user.id}')
    force_authenticate(req, user=admin_user)
    res_ett_lec = view_ett(req)
    assert res_ett_lec.status_code == 200
    ett_lec_ids = [item['id'] for item in res_ett_lec.data]
    assert ett1.id in ett_lec_ids and ett2.id not in ett_lec_ids, f"Exam Timetable lecturer filter failed: {ett_lec_ids}"
    print("✓ Exam Timetable correctly filtered by lecturer.")

    print("\n--- 2. Testing Papers (Exams & Tests) Filtering by Faculty, Course, Academic Year ---")
    exam1, _ = Exam.objects.get_or_create(
        title='BIT101 Assessment', course=course_a, course_unit=unit_a1, lecturer=lecturer_user,
        defaults={'is_published': True, 'review_status': 'approved', 'academic_year': '2026/2027', 'semester': 1}
    )
    exam2, _ = Exam.objects.get_or_create(
        title='BBA101 Assessment', course=course_b, course_unit=unit_b1, lecturer=lecturer_user,
        defaults={'is_published': True, 'review_status': 'approved', 'academic_year': '2025/2026', 'semester': 1}
    )
    req = factory.get(f'/exams/?faculty={faculty_a.id}&academic_year=2026/2027')
    force_authenticate(req, user=admin_user)
    view_ex = ExamViewSet.as_view({'get': 'list'})
    res_ex = view_ex(req)
    assert res_ex.status_code == 200
    ex_ids = [item['id'] for item in res_ex.data]
    assert exam1.id in ex_ids and exam2.id not in ex_ids, f"Exam filter failed: {ex_ids}"
    print("✓ Exams correctly filtered by faculty and academic year.")

    test1, _ = Test.objects.get_or_create(
        title='BIT101 Midterm Test', course=course_a, course_unit=unit_a1, lecturer=lecturer_user,
        defaults={'is_published': True, 'academic_year': '2026/2027', 'semester': 1}
    )
    test2, _ = Test.objects.get_or_create(
        title='BBA101 Midterm Test', course=course_b, course_unit=unit_b1, lecturer=lecturer_user,
        defaults={'is_published': True, 'academic_year': '2025/2026', 'semester': 1}
    )
    req = factory.get(f'/tests/?faculty={faculty_a.id}&academic_year=2026/2027')
    force_authenticate(req, user=admin_user)
    view_ts = TestViewSet.as_view({'get': 'list'})
    res_ts = view_ts(req)
    assert res_ts.status_code == 200
    ts_ids = [item['id'] for item in res_ts.data]
    assert test1.id in ts_ids and test2.id not in ts_ids, f"Test filter failed: {ts_ids}"
    print("✓ Tests correctly filtered by faculty and academic year.")

    print("\n--- 3. Testing Exam & Test Submissions Filtering by Faculty, Course, Course Unit, Academic Year ---")
    att_ex1, _ = ExamAttempt.objects.get_or_create(
        student=student_user, exam=exam1,
        defaults={'completed_at': timezone.now(), 'score': 85.0, 'is_graded': True, 'passed': True, 'submission_type': 'manual'}
    )
    req = factory.get(f'/exam-attempts/?faculty={faculty_a.id}&course={course_a.id}&course_unit={unit_a1.id}&academic_year=2026/2027')
    force_authenticate(req, user=admin_user)
    view_ea = ExamAttemptViewSet.as_view({'get': 'list'})
    res_ea = view_ea(req)
    assert res_ea.status_code == 200
    ea_ids = [item['id'] for item in res_ea.data]
    assert att_ex1.id in ea_ids, f"Exam attempt not found in filtered list: {ea_ids}"
    print("✓ Exam Submissions correctly filtered by faculty, course, course unit, and academic year.")

    att_ts1, _ = TestAttempt.objects.get_or_create(
        student=student_user, test=test1,
        defaults={'completed_at': timezone.now(), 'score': 90.0, 'passed': True, 'submission_type': 'manual'}
    )
    req = factory.get(f'/test-attempts/?faculty={faculty_a.id}&course={course_a.id}&course_unit={unit_a1.id}&academic_year=2026/2027')
    force_authenticate(req, user=admin_user)
    view_ta = TestAttemptViewSet.as_view({'get': 'list'})
    res_ta = view_ta(req)
    assert res_ta.status_code == 200
    ta_ids = [item['id'] for item in res_ta.data]
    assert att_ts1.id in ta_ids, f"Test attempt not found in filtered list: {ta_ids}"
    print("✓ Test Submissions correctly filtered by faculty, course, course unit, and academic year.")

    print("\n--- 4. Testing Live Proctoring Monitor Feed Filtering by Faculty, Course, Course Unit ---")
    # Create active proctor snapshots
    snap1 = ProctorSnapshot.objects.create(
        student=student_user, exam=exam1, is_camera_active=True, tab_switches_count=1,
        image_data='data:image/jpeg;base64,sample123'
    )
    req = factory.get(f'/proctoring-monitor/live_feeds/?faculty={faculty_a.id}&course={course_a.id}&course_unit={unit_a1.id}')
    force_authenticate(req, user=admin_user)
    view_pm = ProctoringMonitorViewSet.as_view({'get': 'live_feeds'})
    res_pm = view_pm(req)
    assert res_pm.status_code == 200
    assert len(res_pm.data) >= 1, f"Expected at least 1 feed, got {len(res_pm.data)}"
    feed = res_pm.data[0]
    assert feed['student_name'] == student_user.get_full_name() or feed['student_username'] == student_user.username
    print("✓ Live Proctoring Monitor correctly filtered feeds by faculty, course, and course unit.")

    print("\n--- 5. Testing Proctoring Snapshot Retention, History, and Auto/Manual Deletion ---")
    # Update retention days
    req = factory.post('/proctoring-settings/update_retention/', {'snapshot_retention_days': 14}, format='json')
    force_authenticate(req, user=admin_user)
    view_ps = ProctoringSettingViewSet.as_view({'post': 'update_retention'})
    res_ps = view_ps(req)
    assert res_ps.status_code == 200
    assert res_ps.data['snapshot_retention_days'] == 14
    print("✓ Snapshot retention period successfully updated to 14 days.")

    # Candidate snapshots endpoint
    req = factory.get(f'/proctoring-monitor/candidate_snapshots/?student_id={student_user.id}')
    force_authenticate(req, user=admin_user)
    view_cs = ProctoringMonitorViewSet.as_view({'get': 'candidate_snapshots'})
    res_cs = view_cs(req)
    assert res_cs.status_code == 200
    assert len(res_cs.data) >= 1
    print("✓ Candidate snapshots retrieval succeeded.")

    # Old snapshot auto-cleanup test
    old_snap = ProctorSnapshot.objects.create(
        student=student_user, exam=exam1, is_camera_active=True, tab_switches_count=0,
        image_data='data:image/jpeg;base64,old123'
    )
    # Backdate captured_at to 20 days ago
    ProctorSnapshot.objects.filter(id=old_snap.id).update(captured_at=timezone.now() - timedelta(days=20))
    deleted_count = cleanup_expired_proctor_snapshots()
    assert deleted_count >= 1, f"Expected at least 1 expired snapshot deleted, got {deleted_count}"
    assert not ProctorSnapshot.objects.filter(id=old_snap.id).exists()
    assert ProctorSnapshot.objects.filter(id=snap1.id).exists()
    print("✓ Auto-cleanup of expired proctor snapshots verified.")

    # Manual candidate snapshot purge
    req = factory.post('/proctoring-monitor/delete_snapshots/', {'student_id': student_user.id}, format='json')
    force_authenticate(req, user=admin_user)
    view_del = ProctoringMonitorViewSet.as_view({'post': 'delete_snapshots'})
    res_del = view_del(req)
    assert res_del.status_code == 200
    assert not ProctorSnapshot.objects.filter(student=student_user).exists()
    print("✓ Manual deletion of candidate snapshots verified.")

    # 6. Biostatistics Examination, Formula Studio, Student Graphs, Auto-Calculation & Grading Flow
    print("\n--- 6. Verifying Biostatistics Studio, Graphs, Calculations & Review Visibility ---")
    bio_exam, _ = Exam.objects.get_or_create(
        title='Principles of Biostatistics - MCEB 1104',
        course=course_a,
        course_unit=unit_a1,
        lecturer=lecturer_user,
        defaults={
            'duration_minutes': 180,
            'is_published': True,
            'is_results_released': False
        }
    )
    bio_exam.is_results_released = False
    bio_exam.is_approved_by_dean = True
    bio_exam.save()
    bio_exam.questions.all().delete()

    # Add Biostatistics Questions
    # Q1: Normal Distribution with calculation and graph plotting enabled
    q1 = Question.objects.create(
        exam=bio_exam,
        section='A',
        question_number='1',
        question_text='A survey was conducted to measure weekly computer hours. Hours were normally distributed with mean 7 and sd 1. Find P(X < 5). Plot normal curve and shade region.',
        question_type='calculation',
        points=20.0,
        formula_data='μ = 7, σ = 1 | Z = (X - μ) / σ',
        guidelines='Award 5 marks for Z calculation; 5 marks for normal curve plot with shaded tail; 10 marks for final probability 0.0228.',
        allow_student_calculation=True,
        allow_student_graph=True
    )

    # Q2: Correlation and Scatter Plot
    q2 = Question.objects.create(
        exam=bio_exam,
        section='B',
        question_number='5',
        question_text='Given Ozone (X) and Melanoma (Y) rates, compute Pearson correlation coefficient r and percentage variation explained R^2. Sketch the scatter plot.',
        question_type='calculation',
        points=20.0,
        formula_data='r = [n∑XY - (∑X)(∑Y)] / √{[n∑X² - (∑X)²][n∑Y² - (∑Y)²]} | R² = r²',
        guidelines='Award 8 marks for sums and formula; 6 marks for r ≈ 0.887; 6 marks for scatter plot and regression line.',
        allow_student_calculation=True,
        allow_student_graph=True
    )

    # Check QuestionStudentSerializer contains allow_student_graph
    from ciu_portal.serializers import QuestionStudentSerializer, QuestionLecturerSerializer
    student_q_data = QuestionStudentSerializer(q1).data
    assert 'allow_student_graph' in student_q_data, "QuestionStudentSerializer must include allow_student_graph"
    assert student_q_data['allow_student_graph'] is True
    assert student_q_data['allow_student_calculation'] is True
    print("✓ QuestionStudentSerializer correctly serializes allow_student_graph and allow_student_calculation.")

    # Candidate starts attempt and submits response with graph and calculation steps
    attempt_bio = ExamAttempt.objects.create(
        student=student_user,
        exam=bio_exam,
        started_at=timezone.now()
    )

    sample_graph_data = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    answers_payload = {
        str(q1.id): {
            'text': 'Z = (5 - 7)/1 = -2. P(Z < -2) = 0.0228 (2.28%). Bell curve drawn with shaded left tail.',
            'graph_image': sample_graph_data,
            'calculation_steps': 'μ = 7, σ = 1; Z = (5 - 7) / 1 = -2; Table lookup = 0.0228'
        },
        str(q2.id): {
            'text': 'r = 474 / 419.03 = 0.887. R^2 = 0.787 (78.7% variation explained). Scatter plot attached.',
            'graph_image': sample_graph_data,
            'calculation_steps': '∑X=76, ∑Y=27, ∑XY=421, ∑X²=1128, ∑Y²=151; r = 0.887'
        }
    }

    # Student submits attempt
    req = factory.post(f'/attempts/{attempt_bio.id}/submit/', {
        'answers': answers_payload,
        'tab_switches': 0,
        'submission_type': 'manual',
        'is_manual_click': True
    }, format='json')
    force_authenticate(req, user=student_user)
    view_sub = ExamAttemptViewSet.as_view({'post': 'submit_exam'})
    res_sub = view_sub(req, pk=attempt_bio.id)
    assert res_sub.status_code == 200
    attempt_bio.refresh_from_db()
    assert attempt_bio.completed_at is not None
    assert attempt_bio.is_graded is False, "Exam submission must be ungraded until reviewed by lecturer"
    assert str(q1.id) in attempt_bio.answers
    assert attempt_bio.answers[str(q1.id)]['graph_image'] == sample_graph_data
    print("✓ Candidate exam attempt with calculation steps & plotted graphs submitted successfully.")

    # Student checks results before release -> Questions withheld
    req = factory.get(f'/attempts/{attempt_bio.id}/results/')
    force_authenticate(req, user=student_user)
    view_res = ExamAttemptViewSet.as_view({'get': 'results'})
    res_withheld = view_res(req, pk=attempt_bio.id)
    assert res_withheld.status_code == 200
    assert res_withheld.data['is_results_released'] is False
    assert len(res_withheld.data['questions']) == 0
    print("✓ Unreleased exam results properly withheld from student candidate.")

    # Lecturer grades the candidate submission
    grading_payload = {
        'grades': {
            str(q1.id): {
                'points_awarded': 20.0,
                'comment': 'Perfect Z-score method and clear normal distribution bell curve with accurate shading.'
            },
            str(q2.id): {
                'points_awarded': 19.0,
                'comment': 'Accurate calculation of Pearson r and well-sketched scatter plot with trend line.'
            }
        },
        'feedback': 'Exceptional performance in Biostatistics quantitative and graphical reasoning.'
    }
    req = factory.post(f'/attempts/{attempt_bio.id}/grade_structured/', grading_payload, format='json')
    force_authenticate(req, user=lecturer_user)
    view_grade = ExamAttemptViewSet.as_view({'post': 'grade_structured'})
    res_grade = view_grade(req, pk=attempt_bio.id)
    assert res_grade.status_code == 200
    attempt_bio.refresh_from_db()
    assert attempt_bio.is_graded is True
    # Total points = 40, earned = 39, score = 39/40 * 100 = 97.5%
    assert attempt_bio.score == 97.5
    assert attempt_bio.passed is True
    print(f"✓ Lecturer graded structured questions: Score = {attempt_bio.score}%, Passed = {attempt_bio.passed}.")

    # Release results and verify visibility for student and lecturer
    bio_exam.is_results_released = True
    bio_exam.save()

    req = factory.get(f'/attempts/{attempt_bio.id}/results/')
    force_authenticate(req, user=student_user)
    res_released = view_res(req, pk=attempt_bio.id)
    assert res_released.status_code == 200
    assert res_released.data['is_results_released'] is True
    assert len(res_released.data['questions']) == 2
    # Verify student can see submitted answer including graph and lecturer awarded points
    att_data = res_released.data['attempt']
    assert att_data['answers'][str(q1.id)]['graph_image'] == sample_graph_data
    assert att_data['structured_grades'][str(q1.id)]['points_awarded'] == 20.0
    assert att_data['score'] == 97.5
    print("✓ Candidate results visibility verified with questions, submitted graph drawings, and lecturer grading.")

    print("\n==================================================")
    print("✅ ALL LATEST REQUIREMENTS TESTS PASSED PERFECTLY!")
    print("==================================================")

if __name__ == '__main__':
    run_tests()
