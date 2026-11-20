import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings')

import django
django.setup()

from django.test import TestCase
from rest_framework.test import APIClient
from rest_framework import status
from django.utils import timezone
from ciu_portal.models import (
    User, Faculty, Course, CourseUnit, Exam, Question, Test, TestQuestion,
    ClearanceGateSetting, TemporaryClearance, TestAttempt, ExamAttempt
)
from ciu_portal.clearance import check_student_clearance

def run_tests():
    print("=== STARTING CLEARANCE GATES & OTP INTEGRATION TESTS ===")

    # 1. Setup admin and student users
    admin_user, _ = User.objects.get_or_create(
        username='test_gate_admin',
        defaults={'email': 'gate_admin@ciu.ac.ug', 'role': 'admin', 'is_superuser': True}
    )
    admin_user.set_password('AdminPass123!')
    admin_user.save()

    lecturer_user, _ = User.objects.get_or_create(
        username='test_gate_lecturer',
        defaults={'email': 'gate_lecturer@ciu.ac.ug', 'role': 'lecturer'}
    )
    lecturer_user.set_password('LecturerPass123!')
    lecturer_user.save()

    student_user, _ = User.objects.get_or_create(
        username='test_gate_student',
        defaults={
            'email': 'gate_student@ciu.ac.ug',
            'role': 'student',
            'reg_number': '2026/GATE/STD/001',
            'tuition_paid_percentage': 0.0
        }
    )
    student_user.set_password('StudentPass123!')
    student_user.tuition_paid_percentage = 0.0
    student_user.save()

    # Clear any temporary clearances for this student
    TemporaryClearance.objects.filter(student=student_user).delete()

    faculty, _ = Faculty.objects.get_or_create(code='GATE_FAC', defaults={'name': 'Gate Faculty'})
    course, _ = Course.objects.get_or_create(code='GATE_CRS', defaults={'name': 'Gate Course', 'faculty': faculty})
    student_user.faculty = faculty
    student_user.assigned_courses.add(course)
    student_user.save()

    client = APIClient()

    # 2. Test Gate Model default settings
    gate_setting = ClearanceGateSetting.get_settings()
    gate_setting.is_test_50_gate_enabled = True
    gate_setting.is_exam_100_gate_enabled = True
    gate_setting.save()

    # Verify when gates are ON:
    cl = check_student_clearance(student_user, acad="2026/2027", sem="1")
    assert cl['is_test_cleared'] is False, f"Expected is_test_cleared to be False when 50% gate is ON and tuition=0%, got {cl}"
    assert cl['is_exam_cleared'] is False, f"Expected is_exam_cleared to be False when 100% gate is ON and tuition=0%, got {cl}"
    print("✓ Gates ON: 0% tuition student is blocked from tests and exams as expected.")

    # 3. Test Non-Admin cannot toggle gates (Permission enforcement)
    client.force_authenticate(user=lecturer_user)
    resp = client.post('/api/clearance-gate-settings/toggle_50_test_gate/', {})
    assert resp.status_code == status.HTTP_403_FORBIDDEN, f"Lecturer should be 403 Forbidden, got {resp.status_code}"
    resp = client.post('/api/clearance-gate-settings/toggle_100_exam_gate/', {})
    assert resp.status_code == status.HTTP_403_FORBIDDEN, f"Lecturer should be 403 Forbidden, got {resp.status_code}"
    print("✓ Non-admin cannot toggle 50% or 100% clearance gates (403 Forbidden enforced).")

    # 4. Test Admin CAN toggle 50% test gate OFF
    client.force_authenticate(user=admin_user)
    resp = client.post('/api/clearance-gate-settings/toggle_50_test_gate/', {'is_test_50_gate_enabled': False})
    print("Toggle response data:", resp.status_code, resp.data)
    assert resp.status_code == status.HTTP_200_OK, f"Admin toggle failed: {resp.data}"
    assert resp.data['is_test_50_gate_enabled'] is False, "Gate should be False"

    # Verify when 50% gate is OFF:
    cl = check_student_clearance(student_user, acad="2026/2027", sem="1")
    assert cl['is_test_cleared'] is True, f"Expected is_test_cleared to be True when 50% gate is OFF, got {cl}"
    assert cl['is_exam_cleared'] is False, f"Expected is_exam_cleared to be False when 100% gate is still ON, got {cl}"
    print("✓ 50% Gate OFF: Student with 0% tuition can access tests, while 100% exam gate remains enforced.")

    # 5. Test Admin CAN toggle 100% exam gate OFF
    resp = client.post('/api/clearance-gate-settings/toggle_100_exam_gate/', {'is_exam_100_gate_enabled': False})
    assert resp.status_code == status.HTTP_200_OK, f"Admin toggle failed: {resp.data}"
    assert resp.data['is_exam_100_gate_enabled'] is False, "Gate should be False"

    # Verify when both gates are OFF:
    cl = check_student_clearance(student_user, acad="2026/2027", sem="1")
    assert cl['is_test_cleared'] is True, f"Expected is_test_cleared to be True, got {cl}"
    assert cl['is_exam_cleared'] is True, f"Expected is_exam_cleared to be True, got {cl}"
    print("✓ 100% Gate OFF: Student with 0% tuition can access exams.")

    # 6. Test Start Exam and Start Test access with gates OFF
    # Create test
    test_obj, _ = Test.objects.get_or_create(
        title="Gate Verification Test",
        defaults={
            'course': course,
            'lecturer': lecturer_user,
            'is_published': True,
            'duration_minutes': 60,
            'due_date': timezone.now() + timezone.timedelta(days=2),
            'academic_year': '2026/2027',
            'semester': 1
        }
    )
    # Student must not have must_change_password=True for attempting
    student_user.must_change_password = False
    student_user.save()

    # Clean any prior attempts for a clean test run
    TestAttempt.objects.filter(student=student_user, test=test_obj).delete()
    client.force_authenticate(user=student_user)
    resp_test = client.post(f'/api/tests/{test_obj.id}/start_attempt/', {})
    assert resp_test.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED], f"Student should start test with gate OFF, got {resp_test.status_code}: {resp_test.data}"
    print("✓ Student started test successfully when 50% gate is OFF.")

    # Create exam
    exam_obj, _ = Exam.objects.get_or_create(
        title="Gate Verification Final Exam",
        defaults={
            'course': course,
            'lecturer': lecturer_user,
            'is_published': True,
            'is_active': True,
            'is_approved_by_dean': True,
            'duration_minutes': 120,
            'due_date': timezone.now() + timezone.timedelta(days=2),
            'academic_year': '2026/2027',
            'semester': 1
        }
    )
    ExamAttempt.objects.filter(student=student_user, exam=exam_obj).delete()
    resp_exam = client.post(f'/api/exams/{exam_obj.id}/start_attempt/', {})
    assert resp_exam.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED], f"Student should start exam with gate OFF, got {resp_exam.status_code}: {resp_exam.data}"
    print("✓ Student started exam successfully when 100% gate is OFF.")

    # 7. Test One-Time Password during Single Staff Onboarding
    client.force_authenticate(user=admin_user)
    # Auto-generate OTP
    import uuid
    uniq = str(uuid.uuid4())[:6]
    staff_payload_auto = {
        'full_name': f'Auto OTP Staff {uniq}',
        'email': f'autootp_{uniq}@ciu.ac.ug',
        'role': 'lecturer',
        'faculty': faculty.id
    }
    resp_staff_auto = client.post('/api/admin/users/onboard_single_staff/', staff_payload_auto)
    assert resp_staff_auto.status_code == status.HTTP_201_CREATED, f"Staff onboarding failed: {resp_staff_auto.data}"
    creds_auto = resp_staff_auto.data['credentials']
    assert creds_auto['temporary_password'].startswith('CIU-'), f"Expected CIU- OTP, got {creds_auto['temporary_password']}"
    # Verify user created with must_change_password=True
    created_staff = User.objects.get(username=creds_auto['username'])
    assert created_staff.must_change_password is True, "must_change_password should be True"
    assert created_staff.check_password(creds_auto['temporary_password']) is True, "OTP password should authenticate"
    print(f"✓ Single Staff Onboarding: Auto-generated OTP verified ({creds_auto['temporary_password']}), must_change_password=True.")

    # Custom password
    staff_payload_custom = {
        'full_name': f'Custom Pass Staff {uniq}',
        'email': f'custompass_{uniq}@ciu.ac.ug',
        'role': 'lecturer',
        'faculty': faculty.id,
        'initial_password': 'CustomInitialPass2026!'
    }
    resp_staff_custom = client.post('/api/admin/users/onboard_single_staff/', staff_payload_custom)
    assert resp_staff_custom.status_code == status.HTTP_201_CREATED, f"Staff custom onboarding failed: {resp_staff_custom.data}"
    creds_custom = resp_staff_custom.data['credentials']
    assert creds_custom['temporary_password'] == 'CustomInitialPass2026!', f"Expected custom password, got {creds_custom['temporary_password']}"
    created_custom_staff = User.objects.get(username=creds_custom['username'])
    assert created_custom_staff.must_change_password is True
    assert created_custom_staff.check_password('CustomInitialPass2026!') is True
    print("✓ Single Staff Onboarding: Custom initial password verified, must_change_password=True.")

    # 8. Test Single Student Onboarding with OTP
    student_payload_auto = {
        'full_name': f'Auto OTP Student {uniq}',
        'reg_number': f'2026/OTP/{uniq}',
        'email': f'student_otp_{uniq}@ciu.ac.ug',
        'faculty': faculty.id
    }
    resp_std_auto = client.post('/api/admin/users/onboard_single_student/', student_payload_auto)
    assert resp_std_auto.status_code == status.HTTP_201_CREATED, f"Student onboarding failed: {resp_std_auto.data}"
    creds_std = resp_std_auto.data['credentials']
    assert creds_std['temporary_password'].startswith('CIU-'), f"Expected CIU- OTP, got {creds_std['temporary_password']}"
    created_std = User.objects.get(username=creds_std['username'])
    assert created_std.must_change_password is True
    assert created_std.check_password(creds_std['temporary_password']) is True
    print(f"✓ Single Student Onboarding: Auto-generated OTP verified ({creds_std['temporary_password']}), must_change_password=True.")

    # 9. Test Bulk Staff Onboarding with OTPs
    csv_staff_content = f"Name,Email,Role,Faculty,Password\nBulk Staff A {uniq},bulk_a_{uniq}@ciu.ac.ug,lecturer,{faculty.code},SecretPassA2026!\nBulk Staff B {uniq},bulk_b_{uniq}@ciu.ac.ug,lecturer,{faculty.code},"
    resp_bulk_staff = client.post('/api/admin/users/bulk_onboard_staff/', {
        'content': csv_staff_content,
        'default_password': 'DefaultStaffKampus2026!'
    })
    assert resp_bulk_staff.status_code == status.HTTP_200_OK, f"Bulk staff onboarding failed: {resp_bulk_staff.data}"
    created_bulk = resp_bulk_staff.data['created_users']
    assert len(created_bulk) == 2, f"Expected 2 created staff, got {len(created_bulk)}"
    # Staff A has custom pass
    assert created_bulk[0]['one_time_password'] == 'SecretPassA2026!'
    # Staff B has default/generated OTP
    assert created_bulk[1]['one_time_password'] == 'DefaultStaffKampus2026!'
    print("✓ Bulk Staff Onboarding: Returned OTPs and credentials verified.")

    # 10. Test must_change_password enforcement on exam/test attempt and change_password resolution
    student_user.must_change_password = True
    student_user.save()
    client.force_authenticate(user=student_user)
    gate_setting.is_test_50_gate_enabled = False
    gate_setting.is_exam_100_gate_enabled = False
    gate_setting.save()

    resp_blocked = client.post(f'/api/tests/{test_obj.id}/start_attempt/', {})
    assert resp_blocked.status_code == status.HTTP_403_FORBIDDEN, f"Must change password should block test attempt, got {resp_blocked.status_code}"
    assert 'Security Requirement' in resp_blocked.data['detail']

    # Now change password via /auth/change_password/
    resp_change = client.post('/api/auth/change_password/', {
        'current_password': 'StudentPass123!',
        'new_password': 'NewSecureStudentPass2026!'
    })
    assert resp_change.status_code == status.HTTP_200_OK, f"Change password failed: {resp_change.data}"
    student_user.refresh_from_db()
    assert student_user.must_change_password is False, "must_change_password should now be False"
    print("✓ Mandatory OTP change verified: blocked from starting tests until password updated, and /auth/change_password/ clears flag.")

    # 11. Re-enable Gates and clean up
    gate_setting.is_test_50_gate_enabled = True
    gate_setting.is_exam_100_gate_enabled = True
    gate_setting.save()

    print("\n🎉 ALL CLEARANCE GATES & OTP INTEGRATION TESTS PASSED PERFECTLY!")

if __name__ == '__main__':
    run_tests()
