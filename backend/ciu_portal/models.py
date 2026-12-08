from django.db import models
from django.contrib.auth.models import AbstractUser
from django.conf import settings
from django.utils import timezone
import uuid

class User(AbstractUser):
    ROLE_CHOICES = (
        ('student', 'Student'),
        ('lecturer', 'Lecturer'),
        ('dean', 'Faculty Dean'),
        ('faculty_admin', 'Faculty Secretary'),
        ('registrar', 'Academic Registrar'),
        ('dvc', 'Chancellor (DVC)'),
        ('vc', 'Vice-Chancellor (VC)'),
        ('platform_coordinator', 'Platform Coordinator'),
        ('admin', 'System Admin'),
        ('accounts', 'Accounts Personnel'),
    )
    role = models.CharField(max_length=35, choices=ROLE_CHOICES, default='student', db_index=True)
    GENDER_CHOICES = (
        ('male', 'Male'),
        ('female', 'Female'),
        ('other', 'Other'),
    )
    gender = models.CharField(max_length=20, choices=GENDER_CHOICES, default='other', blank=True, null=True, db_index=True, help_text="User gender (male, female, other)")
    phone = models.CharField(max_length=20, blank=True, null=True)
    tuition_paid_percentage = models.FloatField(default=0.0, help_text="Tuition clearance percentage (0.0 to 100.0)")
    faculty = models.ForeignKey('Faculty', on_delete=models.SET_NULL, null=True, blank=True, related_name='students')
    assigned_faculties = models.ManyToManyField('Faculty', blank=True, related_name='assigned_lecturers', help_text="Faculties assigned to this lecturer or staff member")
    assigned_courses = models.ManyToManyField('Course', blank=True, related_name='assigned_students')
    reg_number = models.CharField(max_length=50, blank=True, null=True, db_index=True, help_text="Official Registration Number (e.g. 2026SOBAT-A001)")
    active_session_key = models.CharField(max_length=64, blank=True, null=True, db_index=True, help_text="Unique active session key for single device login enforcement")
    YEAR_OF_STUDY_CHOICES = (
        (1, 'Year 1'),
        (2, 'Year 2'),
        (3, 'Year 3'),
        (4, 'Year 4'),
    )
    year_of_study = models.IntegerField(choices=YEAR_OF_STUDY_CHOICES, default=1, help_text="Academic Year of Study for students (1-4)")
    SEMESTER_CHOICES = (
        (1, 'Semester 1'),
        (2, 'Semester 2'),
    )
    semester = models.IntegerField(choices=SEMESTER_CHOICES, default=1, help_text="Current Semester of Study for students (1 or 2)")
    academic_year = models.CharField(max_length=20, default='2026/2027', blank=True, null=True, db_index=True, help_text="Current Academic Year (e.g. 2026/2027)")
    entry_year = models.IntegerField(default=2026, blank=True, null=True, help_text="Admission / Entry Year (e.g. 2026)")
    INTAKE_CHOICES = (
        ('January Intake', 'January Intake'),
        ('February Intake', 'February Intake'),
        ('March Intake', 'March Intake'),
        ('April Intake', 'April Intake'),
        ('May Intake', 'May Intake'),
        ('June Intake', 'June Intake'),
        ('July Intake', 'July Intake'),
        ('August Intake', 'August Intake'),
        ('September Intake', 'September Intake'),
        ('October Intake', 'October Intake'),
        ('November Intake', 'November Intake'),
        ('December Intake', 'December Intake'),
    )
    intake = models.CharField(max_length=50, choices=INTAKE_CHOICES, default='August Intake', blank=True, null=True, db_index=True, help_text="Admission Intake (all year round intakes from January to December)")
    must_change_password = models.BooleanField(default=False, help_text="Flag indicating user must change one-time password on login")

    @property
    def registration_number(self):
        if self.reg_number:
            return self.reg_number
        if self.role == 'student':
            fac = self.faculty or (self.get_assigned_faculties_qs().first() if hasattr(self, 'get_assigned_faculties_qs') else None)
            f_code = (fac.code if fac else 'CIU').upper().replace(' ', '')
            return f"2026{f_code}-A{self.id:03d}"
        return ''

    def get_assigned_faculties_qs(self):
        """
        Dynamically return all faculties associated with this user across all assignment vectors:
        direct foreign key (faculty), many-to-many assigned_faculties, dean assignment,
        secretary assignment, assigned courses/units, or student course enrollments.
        """
        if not self.pk:
            return Faculty.objects.none()

        fac_ids = set()
        if self.faculty_id:
            fac_ids.add(self.faculty_id)

        # Many-to-many assigned faculties
        fac_ids.update(self.assigned_faculties.values_list('id', flat=True))

        # Dean of faculty
        fac_ids.update(Faculty.objects.filter(dean=self).values_list('id', flat=True))

        # Secretary of faculty
        fac_ids.update(Faculty.objects.filter(secretary=self).values_list('id', flat=True))

        # Fallback for lecturers if neither direct faculty nor assigned_faculties is explicitly set
        if not fac_ids:
            fac_ids.update(Faculty.objects.filter(assigned_lecturers=self).values_list('id', flat=True))
            fac_ids.update(Faculty.objects.filter(courses__units__lecturers=self).values_list('id', flat=True))
            fac_ids.update(Faculty.objects.filter(courses__in=self.assigned_courses.all()).values_list('id', flat=True))

        # Student enrolled courses/applications
        if self.role == 'student':
            fac_ids.update(Faculty.objects.filter(courses__assigned_students=self).values_list('id', flat=True))
            fac_ids.update(Faculty.objects.filter(courses__applications__student=self, courses__applications__status='approved').values_list('id', flat=True))

        return Faculty.objects.filter(id__in=fac_ids).distinct()

    @property
    def phone_number(self):
        return self.phone

    @phone_number.setter
    def phone_number(self, val):
        self.phone = val
        return None

    def __str__(self):
        return f"{self.username} ({self.get_role_display()})"

class Faculty(models.Model):
    name = models.CharField(max_length=150)
    code = models.CharField(max_length=20, unique=True)
    description = models.TextField(blank=True)
    dean = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, limit_choices_to={'role': 'dean'}, related_name='managed_faculties')
    secretary = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, limit_choices_to={'role': 'faculty_admin'}, related_name='administered_faculties')
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.code} - {self.name}"

class Invitation(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField()
    role = models.CharField(max_length=35, choices=User.ROLE_CHOICES)
    created_by = models.ForeignKey(User, on_delete=models.CASCADE, related_name='created_invitations')
    is_used = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"Invite {self.email} as {self.role} (Used: {self.is_used})"

class Course(models.Model):
    faculty = models.ForeignKey(Faculty, on_delete=models.SET_NULL, null=True, blank=True, related_name='courses')
    name = models.CharField(max_length=150)
    code = models.CharField(max_length=20, unique=True)
    description = models.TextField(blank=True)
    department = models.CharField(max_length=100, blank=True)
    DURATION_CHOICES = (
        (1, '1 Year'),
        (2, '2 Years'),
        (3, '3 Years'),
        (4, '4 Years'),
        (5, '5 Years'),
    )
    duration_years = models.IntegerField(choices=DURATION_CHOICES, default=3, help_text="Duration of the course in academic years")

    def __str__(self):
        return f"{self.code} - {self.name}"

class CourseUnit(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='units')
    name = models.CharField(max_length=150)
    code = models.CharField(max_length=20)
    credit_units = models.IntegerField(default=3)
    YEAR_OF_STUDY_CHOICES = (
        (1, 'Year 1'),
        (2, 'Year 2'),
        (3, 'Year 3'),
        (4, 'Year 4'),
    )
    year_of_study = models.IntegerField(choices=YEAR_OF_STUDY_CHOICES, default=1, db_index=True, help_text="Academic Year of Study for this course unit (1-4)")
    SEMESTER_CHOICES = (
        (1, 'Semester 1'),
        (2, 'Semester 2'),
    )
    semester = models.IntegerField(choices=SEMESTER_CHOICES, default=1, db_index=True, help_text="Semester of Study for this course unit (1 or 2)")
    lecturers = models.ManyToManyField(User, limit_choices_to={'role': 'lecturer'}, related_name='assigned_course_units', blank=True)

    def __str__(self):
        return f"{self.code} - {self.name} (Year {self.year_of_study}, Sem {self.semester}, {self.course.code})"

class Application(models.Model):
    STATUS_CHOICES = (
        ('pending', 'Pending Review'),
        ('approved', 'Approved'),
        ('rejected', 'Rejected'),
    )
    student = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'student'}, related_name='course_applications')
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='applications')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')
    transcript_details = models.TextField(help_text="Academic details, GPA, previous school, etc.")
    applied_at = models.DateTimeField(auto_now_add=True)
    reviewed_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, limit_choices_to={'role__in': ['dean', 'dvc', 'vc']}, related_name='reviewed_applications')
    reviewer_feedback = models.TextField(blank=True, null=True)

    def __str__(self):
        return f"{self.student.username} application for {self.course.code}"

class Exam(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='exams')
    course_unit = models.ForeignKey(CourseUnit, on_delete=models.CASCADE, null=True, blank=True, related_name='exams')
    additional_courses = models.ManyToManyField(Course, blank=True, related_name='shared_exams', help_text="Additional courses this exam is set for")
    additional_course_units = models.ManyToManyField(CourseUnit, blank=True, related_name='shared_exams', help_text="Additional course units this exam is set for")
    lecturer = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'lecturer'}, related_name='created_exams')
    title = models.CharField(max_length=150)
    duration_minutes = models.IntegerField(default=60)
    pass_mark = models.FloatField(default=50.0, help_text="Minimum score required to pass (0.0 to 100.0)")
    max_score = models.FloatField(null=True, blank=True, help_text="Configured maximum score/points the exam is marked out of (e.g. 50, 60, 70, 100). If blank, total question points are used.")
    exam_weight_percentage = models.FloatField(default=100.0, help_text="Exam contribution percentage toward final course grade (e.g. 60 for 60% exam / 40% coursework)")
    coursework_weight_percentage = models.FloatField(default=0.0, help_text="Coursework contribution percentage toward final course grade (e.g. 40 for 40% coursework / 60% exam)")
    scheduled_start = models.DateTimeField(null=True, blank=True)
    YEAR_SCOPING_CHOICES = (
        (0, 'All Years'),
        (1, 'Year 1'),
        (2, 'Year 2'),
        (3, 'Year 3'),
        (4, 'Year 4'),
    )
    year_of_study = models.IntegerField(choices=YEAR_SCOPING_CHOICES, default=0, help_text="Target academic year of study (0 for All Years, 1-4 for specific year)")
    SEMESTER_SCOPING_CHOICES = (
        (0, 'All Semesters'),
        (1, 'Semester 1'),
        (2, 'Semester 2'),
    )
    semester = models.IntegerField(choices=SEMESTER_SCOPING_CHOICES, default=0, db_index=True, help_text="Target semester of study (0 for All Semesters, 1 or 2)")
    academic_year = models.CharField(max_length=20, default='2026/2027', blank=True, null=True, db_index=True, help_text="Target academic year (e.g. 2026/2027)")
    due_date = models.DateTimeField(null=True, blank=True)
    is_active = models.BooleanField(default=False, db_index=True)
    is_published = models.BooleanField(default=False, db_index=True)
    is_approved_by_dean = models.BooleanField(default=False)
    approved_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='approved_exams')
    approved_at = models.DateTimeField(null=True, blank=True)
    REVIEW_STATUS_CHOICES = (
        ('draft', 'Draft'),
        ('pending_approval', 'Pending Dean Approval'),
        ('needs_revision', 'Needs Revision / Sent Back'),
        ('approved', 'Approved by Dean'),
    )
    review_status = models.CharField(max_length=30, choices=REVIEW_STATUS_CHOICES, default='draft', blank=True, db_index=True, help_text="Workflow status for exam review and Dean approval")
    dean_review_comments = models.TextField(blank=True, null=True, help_text="Review feedback or requested revisions from Faculty Dean or authorized reviewer")
    reviewed_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='reviewed_exams')
    reviewed_at = models.DateTimeField(null=True, blank=True)
    is_results_released = models.BooleanField(default=False)
    instructions = models.TextField(blank=True, null=True, help_text="General candidate instructions displayed on the exam paper")
    sections_config = models.JSONField(default=list, blank=True, help_text="Configuration of sections A, B, C, etc. with titles and instructions")
    is_special = models.BooleanField(default=False, db_index=True, help_text="Special exam restricted to specific students (e.g. retakes, makeup)")
    special_students = models.ManyToManyField(User, blank=True, limit_choices_to={'role': 'student'}, related_name='special_exams', help_text="Specific students allowed to sit for this special exam")
    created_at = models.DateTimeField(auto_now_add=True)

    @property
    def pass_percentage(self):
        return self.pass_mark

    def save(self, *args, **kwargs):
        if self.pass_mark is None:
            self.pass_mark = 50.0
        else:
            try:
                self.pass_mark = float(self.pass_mark)
                if not (0.0 <= self.pass_mark <= 100.0):
                    self.pass_mark = 50.0
            except (ValueError, TypeError):
                self.pass_mark = 50.0

        if self.max_score is not None and self.max_score != '':
            try:
                ms = float(self.max_score)
                self.max_score = round(ms, 2) if ms > 0 else None
            except (ValueError, TypeError):
                self.max_score = None
        else:
            self.max_score = None

        try:
            ew = float(self.exam_weight_percentage if self.exam_weight_percentage is not None else 100.0)
            ew = min(max(0.0, ew), 100.0)
        except (ValueError, TypeError):
            ew = 100.0
        self.exam_weight_percentage = round(ew, 2)
        self.coursework_weight_percentage = round(100.0 - self.exam_weight_percentage, 2)
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.title} ({self.course.code})"

class Question(models.Model):
    QUESTION_TYPE_CHOICES = (
        ('mcq', 'Multiple Choice'),
        ('structured', 'Structured / Essay'),
        ('calculation', 'Calculation / Quantitative'),
        ('tabular', 'Tabular / Accounting / Data'),
        ('fill_blank', 'Fill in the Blanks / Matching'),
    )
    OPTION_CHOICES = (
        ('A', 'Option A'),
        ('B', 'Option B'),
        ('C', 'Option C'),
        ('D', 'Option D'),
    )
    exam = models.ForeignKey(Exam, on_delete=models.CASCADE, related_name='questions')
    section = models.CharField(max_length=20, default='A', db_index=True, help_text="Paper section e.g. A, B, C")
    question_number = models.CharField(max_length=30, blank=True, null=True, help_text="Custom question number or label e.g. 1, 2, Part 1a")
    question_text = models.TextField()
    question_type = models.CharField(max_length=20, choices=QUESTION_TYPE_CHOICES, default='mcq', db_index=True)
    points = models.FloatField(default=1.0, help_text="Marks / points allocated to this question")
    guidelines = models.TextField(blank=True, null=True, help_text="Marking guide or instructions for structured answers")
    option_a = models.CharField(max_length=255, blank=True, null=True)
    option_b = models.CharField(max_length=255, blank=True, null=True)
    option_c = models.CharField(max_length=255, blank=True, null=True)
    option_d = models.CharField(max_length=255, blank=True, null=True)
    correct_option = models.CharField(max_length=1, choices=OPTION_CHOICES, blank=True, null=True)
    sub_parts = models.JSONField(default=list, blank=True, help_text="List of sub-questions [{'label': 'a', 'text': '...', 'points': 5}]")
    table_data = models.JSONField(default=None, null=True, blank=True, help_text="Tabular data {'title': '', 'headers': [], 'rows': [[]]}")
    image_data = models.TextField(blank=True, null=True, help_text="Base64 image data URL or JSON list of images for diagrams/graphs")
    image_caption = models.CharField(max_length=255, blank=True, null=True, help_text="Caption for embedded image/diagram")
    formula_data = models.TextField(blank=True, null=True, help_text="Mathematical/statistical/accounting formulas or reference equations")
    allow_student_table = models.BooleanField(default=False, help_text="Allow student to construct a table in their response")
    allow_student_calculation = models.BooleanField(default=False, help_text="Provide calculation working-steps workspace and formula bar to student")
    allow_student_graph = models.BooleanField(default=False, help_text="Allow student to draw/plot graphs and curves in their response")
    order_index = models.IntegerField(default=0, help_text="Display order within section")

    def __str__(self):
        return f"Q [{self.get_question_type_display()}]: {self.question_text[:50]} (Exam: {self.exam.title})"

class ExamAttempt(models.Model):
    student = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'student'}, related_name='exam_attempts')
    exam = models.ForeignKey(Exam, on_delete=models.CASCADE, related_name='attempts')
    started_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    answers = models.JSONField(default=dict, blank=True, help_text="Format: {'question_id': 'A/B/C/D' or text for structured answers}")
    structured_grades = models.JSONField(default=dict, blank=True, help_text="Format: {'question_id': {'points_awarded': float, 'max_points': float, 'comment': str}}")
    is_graded = models.BooleanField(default=False, help_text="False if manual grading or review by lecturer is pending")
    score = models.FloatField(default=0.0, help_text="Percentage score from 0 to 100")
    passed = models.BooleanField(default=False, help_text="Set to True/False once graded by lecturer/authorised user")
    tab_switches_count = models.IntegerField(default=0)
    camera_state = models.CharField(max_length=40, default='unknown', blank=True, help_text="Latest proctoring camera state (camera_on, camera_off, camera_blocked, face_not_visible, mic_off, unknown)")
    camera_violation_count = models.IntegerField(default=0, help_text="Count of camera-off, blocked-camera, or face-not-visible violations")
    camera_events = models.JSONField(default=list, blank=True, help_text="Chronological log of camera states and visibility violations during attempt")
    auto_submitted_reason = models.CharField(max_length=255, null=True, blank=True)
    is_late = models.BooleanField(default=False, help_text="Indicates whether attempt or submission occurred after regular stop time")
    late_submission_reason = models.TextField(blank=True, null=True, help_text="Student comments explaining reason for late submission")

    SUBMISSION_TYPE_CHOICES = (
        ('manual', 'Manual Submission'),
        ('system', 'System Auto-Submit'),
        ('security logs', 'Security Logs Triggered'),
    )
    submission_type = models.CharField(
        max_length=30,
        choices=SUBMISSION_TYPE_CHOICES,
        default='manual',
        blank=True,
        help_text="Type of submission: manual, system, or security logs"
    )

    def get_submission_type_display_safe(self):
        if not self.completed_at:
            return 'In Progress'
        if self.submission_type == 'manual' and not self.auto_submitted_reason:
            return 'Manual Submission'
        if self.submission_type in ['system', 'security logs']:
            return dict(self.SUBMISSION_TYPE_CHOICES).get(self.submission_type, self.submission_type.title())
        if self.auto_submitted_reason:
            reason_lower = self.auto_submitted_reason.lower()
            if any(k in reason_lower for k in ['tab switch', 'security', 'lockdown', 'blur']):
                return 'Security Logs Triggered'
            return 'System Auto-Submit'
        if self.submission_type == 'manual':
            return 'Manual Submission'
        return 'System Auto-Submit'

    def __str__(self):
        return f"{self.student.username} - {self.exam.title} (Score: {self.score}%)"

class Test(models.Model):
    CATEGORY_CHOICES = (
        ('quiz', 'Quiz'),
        ('practice', 'Practice Test'),
        ('unit_test', 'Unit Test'),
        ('midterm', 'Midterm Test'),
        ('assignment', 'Assignment Test'),
    )
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='tests')
    course_unit = models.ForeignKey(CourseUnit, on_delete=models.CASCADE, null=True, blank=True, related_name='tests')
    additional_courses = models.ManyToManyField(Course, blank=True, related_name='shared_tests', help_text="Additional courses this test is set for")
    additional_course_units = models.ManyToManyField(CourseUnit, blank=True, related_name='shared_tests', help_text="Additional course units this test is set for")
    lecturer = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'lecturer'}, related_name='created_tests')
    title = models.CharField(max_length=150)
    description = models.TextField(blank=True)
    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES, default='quiz')
    duration_minutes = models.IntegerField(default=30)
    scheduled_start = models.DateTimeField(null=True, blank=True)
    total_marks = models.IntegerField(default=100)
    pass_percentage = models.FloatField(default=50.0)
    pass_mark = models.FloatField(default=50.0, help_text="Minimum percentage score required to pass (0.0 to 100.0)")
    allowed_attempts = models.IntegerField(default=1, help_text="Set to 0 or -1 for unlimited attempts")
    is_published = models.BooleanField(default=False, db_index=True)
    is_results_released = models.BooleanField(default=True, help_text="Whether test results & scorecards are released to students")
    year_of_study = models.IntegerField(choices=((0, 'All Years'), (1, 'Year 1'), (2, 'Year 2'), (3, 'Year 3'), (4, 'Year 4')), default=0, help_text="Target academic year of study")
    SEMESTER_SCOPING_CHOICES = (
        (0, 'All Semesters'),
        (1, 'Semester 1'),
        (2, 'Semester 2'),
    )
    semester = models.IntegerField(choices=SEMESTER_SCOPING_CHOICES, default=0, db_index=True, help_text="Target semester of study (0 for All Semesters, 1 or 2)")
    academic_year = models.CharField(max_length=20, default='2026/2027', blank=True, null=True, db_index=True, help_text="Target academic year (e.g. 2026/2027)")
    due_date = models.DateTimeField(null=True, blank=True)
    is_special = models.BooleanField(default=False, db_index=True, help_text="Special test restricted to specific students (e.g. retakes, makeup)")
    special_students = models.ManyToManyField(User, blank=True, limit_choices_to={'role': 'student'}, related_name='special_tests', help_text="Specific students allowed to sit for this special test")
    created_at = models.DateTimeField(auto_now_add=True)

    def save(self, *args, **kwargs):
        if self.pass_mark is not None and (self.pass_percentage is None or (self.pass_percentage == 50.0 and self.pass_mark != 50.0)):
            self.pass_percentage = self.pass_mark
        elif self.pass_percentage is not None and (self.pass_mark is None or (self.pass_mark == 50.0 and self.pass_percentage != 50.0)):
            self.pass_mark = self.pass_percentage
        elif self.pass_mark is not None:
            self.pass_percentage = self.pass_mark
        elif self.pass_percentage is not None:
            self.pass_mark = self.pass_percentage
        super().save(*args, **kwargs)

    def __str__(self):
        return f"[{self.get_category_display()}] {self.title} ({self.course.code})"

class TestQuestion(models.Model):
    TYPE_CHOICES = (
        ('mcq', 'Multiple Choice'),
        ('tf', 'True / False'),
        ('short', 'Short Answer'),
    )
    test = models.ForeignKey(Test, on_delete=models.CASCADE, related_name='questions')
    section = models.CharField(max_length=20, default='A', blank=True, db_index=True, help_text="Paper section e.g. A, B, C")
    question_number = models.CharField(max_length=30, blank=True, null=True, help_text="Custom question number or label e.g. 1, 2, Part 1a")
    order_index = models.IntegerField(default=0, help_text="Display order within section")
    question_text = models.TextField()
    question_type = models.CharField(max_length=10, choices=TYPE_CHOICES, default='mcq')
    option_a = models.CharField(max_length=255, blank=True, null=True)
    option_b = models.CharField(max_length=255, blank=True, null=True)
    option_c = models.CharField(max_length=255, blank=True, null=True)
    option_d = models.CharField(max_length=255, blank=True, null=True)
    correct_answer = models.CharField(max_length=255, help_text="Option letter (A/B/C/D), True/False, or exact text")
    points = models.FloatField(default=1.0)
    explanation = models.TextField(blank=True, null=True, help_text="Explanation shown after attempt submission")

    def __str__(self):
        return f"Q: {self.question_text[:50]} (Test: {self.test.title})"

class TestAttempt(models.Model):
    student = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'student'}, related_name='test_attempts')
    test = models.ForeignKey(Test, on_delete=models.CASCADE, related_name='attempts')
    attempt_number = models.IntegerField(default=1)
    started_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    answers = models.JSONField(default=dict, blank=True)
    structured_grades = models.JSONField(default=dict, blank=True, help_text="Format: {'question_id': {'points_awarded': float, 'max_points': float, 'comment': str}}")
    is_graded = models.BooleanField(default=True, help_text="Whether grading/review has been finalized by lecturer/authorised user")
    score = models.FloatField(default=0.0)
    passed = models.BooleanField(default=False)
    tab_switches_count = models.IntegerField(default=0)
    camera_state = models.CharField(max_length=40, default='unknown', blank=True, help_text="Latest proctoring camera state (camera_on, camera_off, camera_blocked, face_not_visible, mic_off, unknown)")
    camera_violation_count = models.IntegerField(default=0, help_text="Count of camera-off, blocked-camera, or face-not-visible violations")
    camera_events = models.JSONField(default=list, blank=True, help_text="Chronological log of camera states and visibility violations during attempt")
    auto_submitted_reason = models.CharField(max_length=255, null=True, blank=True)
    feedback = models.TextField(blank=True, null=True)
    is_late = models.BooleanField(default=False, help_text="Indicates whether attempt or submission occurred after regular stop time")
    late_submission_reason = models.TextField(blank=True, null=True, help_text="Student comments explaining reason for late submission")

    SUBMISSION_TYPE_CHOICES = (
        ('manual', 'Manual Submission'),
        ('system', 'System Auto-Submit'),
        ('security logs', 'Security Logs Triggered'),
    )
    submission_type = models.CharField(
        max_length=30,
        choices=SUBMISSION_TYPE_CHOICES,
        default='manual',
        blank=True,
        help_text="Type of submission: manual, system, or security logs"
    )

    def get_submission_type_display_safe(self):
        if not self.completed_at:
            return 'In Progress'
        if self.submission_type == 'manual' and not self.auto_submitted_reason:
            return 'Manual Submission'
        if self.submission_type in ['system', 'security logs']:
            return dict(self.SUBMISSION_TYPE_CHOICES).get(self.submission_type, self.submission_type.title())
        if self.auto_submitted_reason:
            reason_lower = self.auto_submitted_reason.lower()
            if any(k in reason_lower for k in ['tab switch', 'security', 'lockdown', 'blur']):
                return 'Security Logs Triggered'
            return 'System Auto-Submit'
        if self.submission_type == 'manual':
            return 'Manual Submission'
        return 'System Auto-Submit'

    def __str__(self):
        return f"{self.student.username} - Attempt #{self.attempt_number} for {self.test.title} (Score: {self.score}%)"

class ClassContent(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='contents')
    lecturer = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'lecturer'}, related_name='uploaded_contents')
    title = models.CharField(max_length=150)
    description = models.TextField(blank=True)
    attachment_url = models.URLField(blank=True, null=True, help_text="URL to file or resource")
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.title} for {self.course.code}"

class AttendanceSession(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='attendance_sessions')
    lecturer = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'lecturer'}, related_name='attendance_sessions')
    code = models.CharField(max_length=6, help_text="Verification code (e.g. 4 digits)")
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"Attendance session for {self.course.code} at {self.created_at}"

class AttendanceRecord(models.Model):
    session = models.ForeignKey(AttendanceSession, on_delete=models.CASCADE, related_name='records')
    student = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'student'}, related_name='attendance_records')
    marked_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ('session', 'student')

    def __str__(self):
        return f"{self.student.username} attended {self.session.course.code} on {self.marked_at}"

class ClassTimetable(models.Model):
    DAY_CHOICES = (
        ('Monday', 'Monday'),
        ('Tuesday', 'Tuesday'),
        ('Wednesday', 'Wednesday'),
        ('Thursday', 'Thursday'),
        ('Friday', 'Friday'),
        ('Saturday', 'Saturday'),
        ('Sunday', 'Sunday'),
    )
    CLASS_TYPE_CHOICES = (
        ('lecture', 'Lecture'),
        ('tutorial', 'Tutorial'),
        ('lab', 'Practical Lab'),
        ('workshop', 'Workshop'),
    )
    faculty = models.ForeignKey(Faculty, on_delete=models.CASCADE, related_name='class_timetables')
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='class_timetables')
    course_unit = models.ForeignKey(CourseUnit, on_delete=models.CASCADE, null=True, blank=True, related_name='class_timetables')
    lecturer = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'lecturer'}, related_name='class_timetables')
    class_date = models.DateField(null=True, blank=True, help_text="Specific calendar date for the class slot")
    day_of_week = models.CharField(max_length=15, choices=DAY_CHOICES)
    start_time = models.TimeField()
    end_time = models.TimeField()
    room = models.CharField(max_length=100)
    year_of_study = models.IntegerField(choices=((0, 'All Years'), (1, 'Year 1'), (2, 'Year 2'), (3, 'Year 3'), (4, 'Year 4')), default=0, help_text="Target academic year of study")
    academic_year = models.CharField(max_length=20, default='2026/2027', blank=True, null=True, help_text="Target academic year (e.g. 2026/2027)")
    class_type = models.CharField(max_length=20, choices=CLASS_TYPE_CHOICES, default='lecture')
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='created_class_timetables')
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        date_str = f" on {self.class_date}" if self.class_date else ""
        return f"{self.course.code} ({self.day_of_week}{date_str} {self.start_time}-{self.end_time} in {self.room})"

class ExamTimetable(models.Model):
    faculty = models.ForeignKey(Faculty, on_delete=models.CASCADE, related_name='exam_timetables')
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='exam_timetables')
    additional_courses = models.ManyToManyField(Course, blank=True, related_name='shared_exam_timetables', help_text="Additional target courses for shared course units")
    course_unit = models.ForeignKey(CourseUnit, on_delete=models.CASCADE, null=True, blank=True, related_name='exam_timetables')
    lecturer = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, limit_choices_to={'role': 'lecturer'}, related_name='timetabled_exams')
    exam = models.ForeignKey(Exam, on_delete=models.SET_NULL, null=True, blank=True, related_name='timetables')
    title = models.CharField(max_length=150)
    exam_date = models.DateField()
    start_time = models.TimeField()
    end_time = models.TimeField()
    year_of_study = models.IntegerField(choices=((0, 'All Years'), (1, 'Year 1'), (2, 'Year 2'), (3, 'Year 3'), (4, 'Year 4')), default=0, help_text="Target academic year of study")
    semester = models.IntegerField(choices=((0, 'All Semesters'), (1, 'Semester 1'), (2, 'Semester 2')), default=1, help_text="Target semester of study")
    academic_year = models.CharField(max_length=20, default='2026/2027', blank=True, null=True, help_text="Target academic year (e.g. 2026/2027)")
    venue = models.CharField(max_length=100)
    invigilator = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, limit_choices_to={'role': 'lecturer'}, related_name='invigilated_exams')
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='created_exam_timetables')
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.title} on {self.exam_date} ({self.start_time}-{self.end_time} at {self.venue})"

class SystemLog(models.Model):
    LEVEL_CHOICES = (
        ('INFO', 'Information'),
        ('WARNING', 'Warning'),
        ('ERROR', 'Error'),
        ('AUDIT', 'Security Audit'),
    )
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='system_logs')
    action = models.CharField(max_length=150)
    level = models.CharField(max_length=10, choices=LEVEL_CHOICES, default='INFO', db_index=True)
    details = models.TextField(blank=True, null=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    timestamp = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        indexes = [
            models.Index(fields=['-timestamp']),
            models.Index(fields=['level', '-timestamp']),
        ]

    def __str__(self):
        return f"[{self.timestamp.strftime('%Y-%m-%d %H:%M:%S')}] [{self.level}] {self.action} by {self.user.username if self.user else 'System'}"

class ProctoringSetting(models.Model):
    is_proctoring_enabled = models.BooleanField(default=True, help_text="Global live assessment proctoring toggle controlled by System Admin")
    auto_submit_on_tab_switch = models.BooleanField(default=True, help_text="Global switch: whether exceeding tab switch limit auto-submits assessments (True) or only logs (False)")
    require_webcam = models.BooleanField(default=True, help_text="Requires webcam / camera stream monitoring during assessment")
    strict_tab_switch_limit = models.IntegerField(default=3, help_text="Max tab switches allowed before auto-submit")
    snapshot_retention_days = models.IntegerField(default=30, help_text="Number of days to retain proctoring snapshots before automatic deletion (0 = delete immediately, -1 = indefinite)")
    updated_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Proctoring Active: {self.is_proctoring_enabled}"

class ClearanceGateSetting(models.Model):
    is_test_50_gate_enabled = models.BooleanField(
        default=True,
        help_text="Global 50% tuition clearance gate for students to sit for tests/quizzes. Controlled strictly by System Admin."
    )
    is_exam_100_gate_enabled = models.BooleanField(
        default=True,
        help_text="Global 100% tuition clearance gate for students to sit for final examinations. Controlled strictly by System Admin."
    )
    updated_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='updated_clearance_gates')
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Clearance Gates Setting: 50% Tests={self.is_test_50_gate_enabled}, 100% Exams={self.is_exam_100_gate_enabled}"

    @classmethod
    def get_settings(cls):
        obj, _ = cls.objects.get_or_create(
            id=1,
            defaults={
                'is_test_50_gate_enabled': True,
                'is_exam_100_gate_enabled': True
            }
        )
        return obj

class SystemNoticeSetting(models.Model):
    NOTICE_TYPE_CHOICES = (
        ('warning', 'Update / Maintenance in Progress'),
        ('info', 'General Notice / Information'),
        ('critical', 'Critical Maintenance (Access Restricted)'),
    )
    is_active = models.BooleanField(default=False, help_text="Broadcast system update notice before login")
    title = models.CharField(max_length=255, default="System Update in Progress", blank=True)
    message = models.TextField(default="The myKampus portal is currently undergoing scheduled system updates and maintenance. You may experience brief intermittent connectivity. All exam and test submissions are safely preserved.", blank=True)
    notice_type = models.CharField(max_length=20, choices=NOTICE_TYPE_CHOICES, default='warning')
    is_blocking = models.BooleanField(default=False, help_text="Block regular student and staff logins while maintenance is underway")
    start_time = models.DateTimeField(null=True, blank=True)
    end_time = models.DateTimeField(null=True, blank=True)
    updated_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"System Notice: {self.title} (Active: {self.is_active})"

def log_system_event(user, action, level='INFO', details='', ip_address=None):
    try:
        from .middleware import get_current_client_ip, _normalize_valid_ip
        resolved_ip = _normalize_valid_ip(ip_address) if ip_address else get_current_client_ip()
        SystemLog.objects.create(
            user=user if user and getattr(user, 'is_authenticated', False) else None,
            action=str(action)[:150],
            level=level,
            details=str(details),
            ip_address=resolved_ip
        )
    except Exception:
        pass


class TemporaryClearance(models.Model):
    CLEARANCE_TYPE_CHOICES = (
        ('both', 'Tests & Exams (50% & 100% Gates)'),
        ('tests', 'Tests Only (50% Gate)'),
        ('exams', 'Exams Only (100% Gate)'),
    )
    student = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'student'}, related_name='temporary_clearances', db_index=True)
    granted_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='granted_clearances')
    clearance_type = models.CharField(max_length=20, choices=CLEARANCE_TYPE_CHOICES, default='both')
    valid_from = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField(db_index=True)
    reason = models.TextField(blank=True, default="Financial Guarantee / Dean Approval")
    is_active = models.BooleanField(default=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def is_currently_valid(self):
        from django.utils import timezone
        now = timezone.now()
        return self.is_active and self.valid_from <= now <= self.expires_at

    def __str__(self):
        return f"Temp Clearance for {self.student.username} ({self.clearance_type}) until {self.expires_at.strftime('%Y-%m-%d %H:%M')}"


class QuestionBank(models.Model):
    title = models.CharField(max_length=150)
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='question_banks')
    course_unit = models.ForeignKey(CourseUnit, on_delete=models.SET_NULL, null=True, blank=True, related_name='question_banks')
    created_by = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'lecturer'}, related_name='question_banks')
    description = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.title} ({self.course.code})"


class QuestionBankItem(models.Model):
    TYPE_CHOICES = (
        ('mcq', 'Multiple Choice'),
        ('tf', 'True / False'),
        ('short', 'Short Answer'),
    )
    bank = models.ForeignKey(QuestionBank, on_delete=models.CASCADE, related_name='items')
    question_text = models.TextField()
    question_type = models.CharField(max_length=10, choices=TYPE_CHOICES, default='mcq')
    option_a = models.CharField(max_length=255, blank=True, null=True)
    option_b = models.CharField(max_length=255, blank=True, null=True)
    option_c = models.CharField(max_length=255, blank=True, null=True)
    option_d = models.CharField(max_length=255, blank=True, null=True)
    correct_answer = models.CharField(max_length=255)
    points = models.FloatField(default=1.0)
    explanation = models.TextField(blank=True, null=True)

    def __str__(self):
        return f"Q: {self.question_text[:40]} ({self.bank.title})"


class ProctorSnapshot(models.Model):
    student = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'student'}, related_name='proctor_snapshots', db_index=True)
    test = models.ForeignKey(Test, on_delete=models.CASCADE, null=True, blank=True, related_name='proctor_snapshots')
    exam = models.ForeignKey(Exam, on_delete=models.CASCADE, null=True, blank=True, related_name='proctor_snapshots')
    attempt_id = models.IntegerField(null=True, blank=True, db_index=True, help_text="ID of the ExamAttempt or TestAttempt when captured")
    assessment_type = models.CharField(max_length=10, default='exam', choices=(('exam', 'Exam'), ('test', 'Test')), db_index=True)
    image_data = models.TextField(blank=True, default='', help_text="Base64 data URL string for camera snapshot")
    tab_switches_count = models.IntegerField(default=0)
    is_camera_active = models.BooleanField(default=True)
    is_mic_active = models.BooleanField(default=True)
    camera_state = models.CharField(max_length=40, default='camera_on', blank=True, help_text="Camera state: camera_on, camera_off, camera_blocked, face_not_visible, mic_off")
    flag_reason = models.CharField(max_length=255, null=True, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True, help_text="Real client IP address captured during snapshot/proctoring event")
    captured_at = models.DateTimeField(auto_now_add=True, db_index=True)
    prune_at = models.DateTimeField(null=True, blank=True, db_index=True, help_text="Scheduled automatic prune date/time for this snapshot (defaults to captured_at + retention window)")

    def save(self, *args, **kwargs):
        if not self.ip_address:
            try:
                from .middleware import get_current_client_ip
                self.ip_address = get_current_client_ip()
            except Exception:
                pass
        if self.pk is None and self.prune_at is None:
            try:
                setting = ProctoringSetting.objects.filter(id=1).first()
                retention_days = getattr(setting, 'snapshot_retention_days', 30)
                if retention_days is None:
                    retention_days = 30
                if retention_days > 0:
                    base_dt = self.captured_at or timezone.now()
                    self.prune_at = base_dt + timezone.timedelta(days=int(retention_days))
            except Exception:
                pass
        super().save(*args, **kwargs)

    def __str__(self):
        return f"Snapshot {self.student.username} at {self.captured_at.strftime('%H:%M:%S')}"


class Notification(models.Model):
    NOTIFICATION_TYPES = (
        ('submission', 'Student Assessment Submission'),
        ('exam_review', 'Dean Exam Review / Revision'),
        ('results_released', 'Assessment Results Released'),
        ('upcoming_assessment', 'Upcoming Exam / Test Alert'),
        ('proctor_warning', 'Live Proctoring Alert'),
        ('system', 'System Notification'),
    )
    recipient = models.ForeignKey(User, on_delete=models.CASCADE, related_name='notifications', db_index=True)
    sender = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='sent_notifications')
    title = models.CharField(max_length=255)
    message = models.TextField()
    notification_type = models.CharField(max_length=50, choices=NOTIFICATION_TYPES, default='system', db_index=True)
    action_url = models.CharField(max_length=255, blank=True, null=True)
    is_read = models.BooleanField(default=False, db_index=True)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"[{self.notification_type}] {self.title} -> {self.recipient.username}"


class ProctorMessage(models.Model):
    ACTION_CHOICES = (
        ('warning', 'Proctor Warning'),
        ('terminate', 'Termination'),
        ('message', 'Direct Message'),
    )
    student = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={'role': 'student'}, related_name='proctor_messages', db_index=True)
    proctor = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='issued_proctor_messages')
    exam = models.ForeignKey(Exam, on_delete=models.CASCADE, null=True, blank=True, related_name='proctor_messages')
    test = models.ForeignKey(Test, on_delete=models.CASCADE, null=True, blank=True, related_name='proctor_messages')
    action_type = models.CharField(max_length=20, choices=ACTION_CHOICES, default='warning')
    message = models.TextField()
    is_acknowledged = models.BooleanField(default=False, db_index=True)
    acknowledged_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"Proctor Alert ({self.action_type}) to {self.student.username}: {self.message[:40]}"


