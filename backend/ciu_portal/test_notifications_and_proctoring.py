import os
import sys

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings')
django.setup()

from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate
from rest_framework import status
from ciu_portal.models import (
    User, Faculty, Course, CourseUnit, Exam, ExamAttempt,
    Test, TestAttempt, Notification, ProctorMessage
)
from ciu_portal.views import (
    ExamViewSet, TestViewSet, NotificationViewSet, ProctoringMonitorViewSet,
    create_notification
)

def run_tests():
    print("=== STARTING NOTIFICATION & PROCTORING INTEGRATION TESTS ===")

    # Setup test users
    admin_user, _ = User.objects.get_or_create(username='test_admin_notif', defaults={'role': 'admin', 'email': 'admin@test.ciu.ac.ug'})
    dean_user, _ = User.objects.get_or_create(username='test_dean_notif', defaults={'role': 'dean', 'email': 'dean@test.ciu.ac.ug'})
    lecturer_user, _ = User.objects.get_or_create(username='test_lec_notif', defaults={'role': 'lecturer', 'email': 'lec@test.ciu.ac.ug'})
    student_user, _ = User.objects.get_or_create(username='test_stud_notif', defaults={'role': 'student', 'email': 'stud@test.ciu.ac.ug', 'year_of_study': 1, 'semester': 1})

    faculty, _ = Faculty.objects.get_or_create(code='FHS_TEST', defaults={'name': 'Faculty of Health Sciences Test'})
    dean_user.assigned_faculties.add(faculty)
    lecturer_user.assigned_faculties.add(faculty)
    student_user.assigned_faculties.add(faculty)

    course, _ = Course.objects.get_or_create(code='BSN_TEST', defaults={'name': 'Bachelor of Science in Nursing Test', 'faculty': faculty})
    student_user.assigned_courses.add(course)

    course_unit, _ = CourseUnit.objects.get_or_create(code='NSG101_TEST', defaults={'name': 'Foundations of Nursing Test', 'course': course, 'year_of_study': 1, 'semester': 1})
    student_user.assigned_course_units.add(course_unit)

    factory = APIRequestFactory()

    # 1. Test create_notification helper
    notif = create_notification(
        recipient=lecturer_user,
        title="Direct Notification Test",
        message="This is a test notification message.",
        notification_type="system",
        action_url="/dashboard/exams"
    )
    assert notif is not None, "Notification should be created"
    assert notif.recipient == lecturer_user, "Recipient matches"
    assert not notif.is_read, "Default is unread"
    print("✓ create_notification helper verified successfully.")

    # 2. Test NotificationViewSet: list, unread_count, mark_read, mark_all_read
    notif_view = NotificationViewSet.as_view({
        'get': 'list',
    })
    req = factory.get('/api/notifications/')
    force_authenticate(req, user=lecturer_user)
    resp = notif_view(req)
    assert resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED], f"Expected 200, got {resp.status_code}"
    results = resp.data if isinstance(resp.data, list) else resp.data.get('results', [])
    assert any(n['id'] == notif.id for n in results), "Created notification present in list"
    print("✓ NotificationViewSet.list verified.")

    # Test unread count
    unread_view = NotificationViewSet.as_view({'get': 'unread_count'})
    req = factory.get('/api/notifications/unread_count/')
    force_authenticate(req, user=lecturer_user)
    resp = unread_view(req)
    assert resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED]
    assert resp.data['unread_count'] >= 1
    print(f"✓ NotificationViewSet.unread_count verified (count={resp.data['unread_count']}).")

    # Test mark_read
    mark_read_view = NotificationViewSet.as_view({'post': 'mark_read'})
    req = factory.post(f'/api/notifications/{notif.id}/mark_read/')
    force_authenticate(req, user=lecturer_user)
    resp = mark_read_view(req, pk=notif.id)
    assert resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED]
    notif.refresh_from_db()
    assert notif.is_read is True
    print("✓ NotificationViewSet.mark_read verified.")

    # Test mark_all_read
    create_notification(recipient=lecturer_user, title="Second unread", message="Testing mark all read", notification_type="system")
    mark_all_view = NotificationViewSet.as_view({'post': 'mark_all_read'})
    req = factory.post('/api/notifications/mark_all_read/')
    force_authenticate(req, user=lecturer_user)
    resp = mark_all_view(req)
    assert resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED]
    assert Notification.objects.filter(recipient=lecturer_user, is_read=False).count() == 0
    print("✓ NotificationViewSet.mark_all_read verified.")

    # 3. Test Student Upcoming Assessment Notifications within 24 hours
    now = timezone.now()
    soon_exam, _ = Exam.objects.get_or_create(
        title="Upcoming Bioethics Exam",
        course=course,
        defaults={
            'course_unit': course_unit,
            'lecturer': lecturer_user,
            'duration_minutes': 60,
            'is_approved_by_dean': True,
            'scheduled_start': now + timezone.timedelta(hours=3),
            'due_date': now + timezone.timedelta(hours=5),
            'semester': 1,
            'academic_year': '2026/2027'
        }
    )
    # Student listing notifications triggers _check_upcoming_assessments
    req = factory.get('/api/notifications/')
    force_authenticate(req, user=student_user)
    resp = notif_view(req)
    assert resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED]
    student_notifs = Notification.objects.filter(recipient=student_user, notification_type='upcoming_assessment')
    assert student_notifs.exists(), "Student should receive notification about upcoming exam within 24h"
    print(f"✓ Upcoming assessment auto-notification for students verified ({student_notifs.first().title}).")

    # 4. Test Lecturer Notification on Dean Exam Approval and Revision
    exam_for_review, _ = Exam.objects.get_or_create(
        title="Dean Review Exam Test",
        course=course,
        defaults={
            'course_unit': course_unit,
            'lecturer': lecturer_user,
            'duration_minutes': 60,
            'is_published': True,
            'is_approved_by_dean': False,
            'scheduled_start': now + timezone.timedelta(days=2),
            'due_date': now + timezone.timedelta(days=2, hours=2),
            'semester': 1
        }
    )
    exam_for_review.is_published = True
    exam_for_review.is_approved_by_dean = False
    exam_for_review.save()
    exam_view = ExamViewSet.as_view({'post': 'approve_exam'})
    req = factory.post(f'/api/exams/{exam_for_review.id}/approve_exam/')
    force_authenticate(req, user=dean_user)
    resp = exam_view(req, pk=exam_for_review.id)
    assert resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED]
    dean_notif = Notification.objects.filter(recipient=lecturer_user, notification_type='exam_review', metadata__status='approved').first()
    assert dean_notif is not None, "Lecturer should receive dean approval notification"
    assert "approved" in dean_notif.title.lower()
    print(f"✓ Lecturer notification on Dean Approval verified ({dean_notif.title}).")

    # Test Dean send back with comments
    send_back_view = ExamViewSet.as_view({'post': 'send_back_exam'})
    req = factory.post(f'/api/exams/{exam_for_review.id}/send_back_exam/', {'comments': 'Please check Section B weights.'}, format='json')
    force_authenticate(req, user=dean_user)
    resp = send_back_view(req, pk=exam_for_review.id)
    assert resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED]
    revision_notif = Notification.objects.filter(recipient=lecturer_user, notification_type='exam_review', metadata__status='needs_revision').first()
    assert revision_notif is not None, "Lecturer should receive dean revision request"
    assert "Section B weights" in revision_notif.message
    print(f"✓ Lecturer notification on Dean Send Back with Comments verified ({revision_notif.message}).")

    # 5. Test Live Proctoring Warnings and Messages
    proctor_view = ProctoringMonitorViewSet.as_view({
        'post': 'issue_warning',
    })
    req = factory.post('/api/proctoring-monitor/issue_warning/', {
        'candidate_id': student_user.id,
        'exam_id': exam_for_review.id,
        'message': 'Warning: Please keep your face facing the camera at all times.',
        'action_type': 'warning'
    }, format='json')
    force_authenticate(req, user=admin_user)
    resp = proctor_view(req)
    assert resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED], f"Expected 200 or 201, got {resp.status_code}"
    msg_id = resp.data.get('message_id') or (resp.data.get('message') or {}).get('id')

    # Check active_warnings for candidate student
    active_warnings_view = ProctoringMonitorViewSet.as_view({'get': 'active_warnings'})
    req = factory.get('/api/proctoring-monitor/active_warnings/')
    force_authenticate(req, user=student_user)
    resp = active_warnings_view(req)
    assert resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED]
    assert len(resp.data['active_warnings']) >= 1
    assert resp.data['active_warnings'][0]['id'] == msg_id
    print("✓ ProctoringMonitor.active_warnings verified for student.")

    # Check stream_snapshot also returns the active warning
    snapshot_view = ProctoringMonitorViewSet.as_view({'post': 'stream_snapshot'})
    req = factory.post('/api/proctoring-monitor/stream_snapshot/', {
        'image_data': 'data:image/jpeg;base64,dGVzdA==',
        'exam_id': exam_for_review.id,
        'tab_switches': 1,
        'is_camera_active': True
    }, format='json')
    force_authenticate(req, user=student_user)
    resp = snapshot_view(req)
    assert resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED]
    assert 'active_warnings' in resp.data
    assert len(resp.data['active_warnings']) >= 1
    print("✓ ProctoringMonitor.stream_snapshot active_warnings delivery verified.")

    # Test acknowledge_warning
    ack_view = ProctoringMonitorViewSet.as_view({'post': 'acknowledge_warning'})
    req = factory.post('/api/proctoring-monitor/acknowledge_warning/', {'message_id': msg_id}, format='json')
    force_authenticate(req, user=student_user)
    resp = ack_view(req)
    assert resp.status_code in [status.HTTP_200_OK, status.HTTP_201_CREATED]
    proc_msg = ProctorMessage.objects.get(id=msg_id)
    assert proc_msg.is_acknowledged is True
    print("✓ ProctoringMonitor.acknowledge_warning verified.")

    print("\n🎉 ALL NOTIFICATION & PROCTORING INTEGRATION TESTS PASSED!")

if __name__ == '__main__':
    run_tests()
