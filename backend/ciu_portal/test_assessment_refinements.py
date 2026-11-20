import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings')

import django
django.setup()

from rest_framework.test import APIClient
from rest_framework import status
from django.utils import timezone
from ciu_portal.models import (
    User, Faculty, Course, CourseUnit, Exam, Question, Test, TestQuestion,
    ExamAttempt, TestAttempt, ProctoringSetting, TemporaryClearance
)

def run_tests():
    print("=== STARTING ASSESSMENT REFINEMENTS VERIFICATION TESTS ===")
    client = APIClient()

    # 1. Setup entities
    admin, _ = User.objects.get_or_create(
        username='admin_refine',
        defaults={'email': 'admin_refine@ciu.ac.ug', 'role': 'admin', 'is_superuser': True}
    )
    admin.set_password('AdminPass123!')
    admin.save()

    lecturer, _ = User.objects.get_or_create(
        username='lecturer_refine',
        defaults={'email': 'lec_refine@ciu.ac.ug', 'role': 'lecturer'}
    )
    lecturer.set_password('LecPass123!')
    lecturer.save()

    faculty, _ = Faculty.objects.get_or_create(
        code="REFINE_FAC",
        defaults={'name': "Faculty of Refinements"}
    )
    course, _ = Course.objects.get_or_create(
        code="REFINE101",
        defaults={'name': "Assessment Refinements Course", 'faculty': faculty}
    )

    student1, _ = User.objects.get_or_create(
        username='student_refine_1',
        defaults={'email': 'stud1_refine@ciu.ac.ug', 'role': 'student'}
    )
    student1.set_password('StudPass123!')
    student1.course = course
    student1.academic_year = '2026/2027'
    student1.semester = 1
    student1.year_of_study = 1
    student1.must_change_password = False
    student1.save()
    student1.assigned_courses.add(course)

    TemporaryClearance.objects.filter(student=student1).delete()
    TemporaryClearance.objects.create(
        student=student1,
        clearance_type='both',
        expires_at=timezone.now() + timezone.timedelta(days=7),
        is_active=True,
        reason='Test verification'
    )

    student2, _ = User.objects.get_or_create(
        username='student_refine_2',
        defaults={'email': 'stud2_refine@ciu.ac.ug', 'role': 'student'}
    )
    student2.set_password('StudPass123!')
    student2.course = course
    student2.academic_year = '2026/2027'
    student2.semester = 1
    student2.year_of_study = 1
    student2.must_change_password = False
    student2.save()
    student2.assigned_courses.add(course)

    # 2. Test Question Number and Section Editing on Test Questions
    test_obj, _ = Test.objects.get_or_create(
        title="Refinements Test 2026",
        defaults={
            'course': course,
            'lecturer': lecturer,
            'is_published': True,
            'duration_minutes': 60,
            'due_date': timezone.now() + timezone.timedelta(days=2),
            'academic_year': '2026/2027',
            'semester': 1
        }
    )

    # Clean existing questions for clean test run
    TestQuestion.objects.filter(test=test_obj).delete()

    client.force_authenticate(user=lecturer)

    # Add questions via TestViewSet.questions POST
    q1_resp = client.post(f'/api/tests/{test_obj.id}/questions/', {
        'section': 'A',
        'question_number': '1',
        'order_index': 0,
        'question_text': 'What is 2 + 2?',
        'question_type': 'mcq',
        'option_a': '3',
        'option_b': '4',
        'option_c': '5',
        'option_d': '6',
        'correct_answer': 'B',
        'points': 2.0
    })
    assert q1_resp.status_code == status.HTTP_201_CREATED, f"Failed to create q1: {q1_resp.data}"
    q1_id = q1_resp.data['id']
    print("✓ Added Question 1 with Section A and Question Number '1'.")

    q2_resp = client.post(f'/api/tests/{test_obj.id}/questions/', {
        'section': 'A',
        'question_number': '2',
        'order_index': 1,
        'question_text': 'What is 5 x 5?',
        'question_type': 'mcq',
        'option_a': '20',
        'option_b': '25',
        'option_c': '30',
        'option_d': '35',
        'correct_answer': 'B',
        'points': 2.0
    })
    assert q2_resp.status_code == status.HTTP_201_CREATED, f"Failed to create q2: {q2_resp.data}"
    q2_id = q2_resp.data['id']

    q3_resp = client.post(f'/api/tests/{test_obj.id}/questions/', {
        'section': 'B',
        'question_number': '3a',
        'order_index': 2,
        'question_text': 'Explain photosynthesis.',
        'question_type': 'short',
        'correct_answer': 'Light reaction and Calvin cycle',
        'points': 5.0
    })
    assert q3_resp.status_code == status.HTTP_201_CREATED, f"Failed to create q3: {q3_resp.data}"
    q3_id = q3_resp.data['id']

    # Edit question number and section via PATCH /test-questions/{id}/
    patch_resp = client.patch(f'/api/test-questions/{q1_id}/', {
        'question_number': '1a',
        'section': 'A',
        'points': 3.0
    })
    assert patch_resp.status_code == status.HTTP_200_OK, f"Failed to patch q1: {patch_resp.data}"
    assert patch_resp.data['question_number'] == '1a', f"Expected '1a', got {patch_resp.data['question_number']}"
    assert patch_resp.data['section'] == 'A'
    assert float(patch_resp.data['points']) == 3.0
    print("✓ Lecturer can edit test question number ('1a') and points via PATCH.")

    # 3. Test Preview Scorecard returns ordered questions for lecturer
    preview_resp = client.get(f'/api/tests/{test_obj.id}/preview_scorecard/')
    assert preview_resp.status_code == status.HTTP_200_OK, f"Scorecard preview failed: {preview_resp.data}"
    preview_qs = preview_resp.data['questions']
    assert len(preview_qs) == 3
    assert preview_qs[0]['question_number'] == '1a'
    assert preview_qs[0]['section'] == 'A'
    assert preview_qs[2]['question_number'] == '3a'
    assert preview_qs[2]['section'] == 'B'
    print("✓ Preview Scorecard orders questions by section and preserves custom question numbers.")

    # 4. Test Student Launch & Question Shuffling per Attempt
    TestAttempt.objects.filter(test=test_obj).delete()

    # Launch attempt for student 1
    client.force_authenticate(user=student1)
    att1_resp = client.post(f'/api/tests/{test_obj.id}/start_attempt/', {})
    assert att1_resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED], f"Start attempt failed: {att1_resp.status_code} {att1_resp.data}"
    att1_id = att1_resp.data['id']

    # Get questions for student 1
    s1_qs_resp = client.get(f'/api/tests/{test_obj.id}/questions/')
    assert s1_qs_resp.status_code == status.HTTP_200_OK
    s1_qs = s1_qs_resp.data
    assert len(s1_qs) == 3
    # Check that section is preserved on student serializer
    assert s1_qs[0]['section'] in ['A', 'B']
    assert 'question_number' in s1_qs[0]

    # Save progress during attempt (simulating local draft / 2s debounce sync)
    save_prog_resp = client.post(f'/api/test-attempts/{att1_id}/save-progress/', {
        'answers': {str(q1_id): 'B', str(q2_id): 'B'},
        'tab_switches': 1
    }, format='json')
    assert save_prog_resp.status_code == status.HTTP_200_OK, f"Save progress failed: {save_prog_resp.data}"
    att1_reloaded = TestAttempt.objects.get(id=att1_id)
    assert att1_reloaded.answers.get(str(q1_id)) == 'B'
    print("✓ Student progress (answers and draft state) safely saved to backend.")

    # 5. Test Tab Switch Logging (Unconditional) and Setting Respect
    client.force_authenticate(user=student1)
    log_resp = client.post('/api/proctoring-monitor/log_tab_switch/', {
        'test_id': test_obj.id,
        'attempt_id': att1_id,
        'tab_switches': 2,
        'title': test_obj.title
    }, format='json')
    assert log_resp.status_code == status.HTTP_200_OK, f"Tab switch log failed: {log_resp.data}"
    assert log_resp.data['tab_switches'] == 2
    assert 'auto_submit_on_tab_switch' in log_resp.data
    att1_reloaded.refresh_from_db()
    assert att1_reloaded.tab_switches_count == 2
    print("✓ Tab switch unconditionally logged to backend audit logs and attempt record.")

    # 6. Test Admin Toggle of auto_submit_on_tab_switch
    client.force_authenticate(user=admin)
    # Admin can toggle switch
    proc_setting, _ = ProctoringSetting.objects.get_or_create(id=1)
    toggle_resp = client.post('/api/proctoring-settings/toggle_tab_switch_auto_submit/', {}, format='json')
    assert toggle_resp.status_code == status.HTTP_200_OK
    new_state = toggle_resp.data['auto_submit_on_tab_switch']
    print(f"✓ Admin toggled auto_submit_on_tab_switch to {new_state}.")

    # Non-admin cannot toggle switch
    client.force_authenticate(user=lecturer)
    forbidden_resp = client.post('/api/proctoring-settings/toggle_tab_switch_auto_submit/', {}, format='json')
    assert forbidden_resp.status_code == status.HTTP_403_FORBIDDEN
    print("✓ Non-admin cannot toggle auto_submit_on_tab_switch (403 Forbidden).")

    # Restore switch to True
    client.force_authenticate(user=admin)
    if not ProctoringSetting.objects.get(id=1).auto_submit_on_tab_switch:
        client.post('/api/proctoring-settings/toggle_tab_switch_auto_submit/', {}, format='json')

    # 7. Test Attempt Auto-Submission upon Grace Period Expiry / Timeout
    client.force_authenticate(user=student1)
    submit_resp = client.post(f'/api/test-attempts/{att1_id}/submit/', {
        'answers': {str(q1_id): 'B', str(q2_id): 'B', str(q3_id): 'Detailed answer'},
        'tab_switches': 2,
        'auto_submitted_reason': 'Test Duration Timeout (3-Minute Network Grace Period Expired): Auto-submitted with accurate student progress.',
        'submission_type': 'system'
    }, format='json')
    assert submit_resp.status_code == status.HTTP_200_OK, f"Submit failed: {submit_resp.data}"
    att1_reloaded.refresh_from_db()
    assert att1_reloaded.completed_at is not None
    assert att1_reloaded.submission_type == 'system'
    assert 'Grace Period Expired' in att1_reloaded.auto_submitted_reason
    print("✓ Auto-submission after 3-minute grace period successfully completed and logged with submission_type='system'.")

    print("\n🎉 ALL ASSESSMENT REFINEMENTS TESTS PASSED PERFECTLY!\n")

if __name__ == '__main__':
    run_tests()
