"""Employees to and from Excel: the sample file, the export, and the import check.

One column list drives all three, and it is the Add employee form's own field
list — the same fields, under the form's labels, in the form's order — so a
filled sample creates the same record the form does, and an export shows
exactly what the form shows.

The company's Settings for that form (``form_settings`` row ``employee-form``:
each field Show, Mandatory or Hide) apply here too. A hidden field has no
column in the sample or the export and is ignored on import; a mandatory one
is marked * and a row that leaves it blank is refused, the way the form refuses
to save it — except where the form itself fills the field in (joining date
today, role Employee, the company's default category and work schedule).

The import is checked before anything is written. ``check`` reads every row,
resolves names (category, department, designation, role, shift, work schedule,
manager) against this company's own records, and validates the HR half with
the very schemas the HR record's own endpoints use, so a PAN or IFSC that the
record would refuse is reported at the check rather than after the person
exists. The endpoint then creates only the ready rows, through the same code
paths as adding one person by hand: seats, the employee-ID series, the salary
structure and the audit log apply exactly as they do to a single hire.

Exports leave PAN, Aadhaar and bank account blank. They are stored encrypted
and shown masked everywhere in the app; a spreadsheet of them in the clear is
exactly the copy the encryption exists to prevent.
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field, replace
from datetime import date, datetime

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Department, Designation, FormSetting, OrgRole, User, WorkSchedule
from app.models.attendance import Shift
from app.models.corehr import EmployeeProfile
from app.models.hrsettings import EmployeeCategory
from app.models.payroll import PayComponent, SalaryStructure
from app.schemas.corehr import EmployeeProfileIn, EmploymentIn
from app.schemas.payroll import MAX_MONTHLY_PAISE, StructureIn

MAX_ROWS = 1000
MAX_BYTES = 4 * 1024 * 1024

#: The example row on the sample sheet. Left as it is, it is skipped — so a
#: file filled in below it imports without anybody having to delete it first.
EXAMPLE_EMAIL = "rahul.sharma@example.com"

STATUS_LABELS = {"active": "Active", "pending_setup": "Pre-joining", "inactive": "Inactive"}

#: Fixed choices, shown as drop-downs and read back by label or by value.
CHOICES: dict[str, list[tuple[str, str]]] = {
    "status": [("active", "Active"), ("pending_setup", "Pre-joining")],
    "gender": [("male", "Male"), ("female", "Female"), ("other", "Other"),
               ("undisclosed", "Prefer not to say")],
    "marital_status": [("single", "Single"), ("married", "Married"), ("divorced", "Divorced"),
                       ("widowed", "Widowed"), ("other", "Other")],
    "blood_group": [(b, b) for b in ("A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-")],
    "disability_status": [("yes", "Yes"), ("no", "No")],
    "emergency_relationship": [(r, r) for r in ("Father", "Mother", "Spouse", "Sibling", "Son",
                                                "Daughter", "Friend", "Other")],
    "permanent_same": [("yes", "Yes"), ("no", "No")],
    "employment_type": [("full_time", "Full-time"), ("part_time", "Part-time"),
                        ("contract", "Contract"), ("intern", "Intern"),
                        ("consultant", "Consultant")],
    "bgv_status": [("pending", "Pending"), ("in_progress", "In progress"),
                   ("cleared", "Cleared"), ("flagged", "Flagged"),
                   ("not_required", "Not required")],
    "attendance_type": [("office", "Office"), ("hybrid", "Hybrid"), ("remote", "Remote"),
                        ("field", "Field")],
    "lwf_applicable": [("yes", "Yes"), ("no", "No")],
}

#: Attendance Settings: several may be given, separated by commas. Blank means any method.
METHODS: list[tuple[str, str]] = [
    ("manual", "Manual Attendance"), ("site", "Site / Geofencing Based"),
    ("biometric", "Biometric Attendance"),
]


@dataclass(frozen=True)
class Column:
    key: str
    header: str
    group: str
    #: The Add employee form's field key, whose Show / Mandatory / Hide this
    #: column follows. None: a part of the form that is always there.
    field: str | None = None
    required: bool = False
    width: int = 18
    help: str = ""
    #: "people": saved on the HR record, which needs the people permission.
    #: "payroll": the salary, which needs the payroll permission.
    needs: str | None = None
    #: False for a column that goes with a field but is never mandatory itself.
    can_require: bool = True


def _c(group: str, key: str, header: str, width: int = 18, help: str = "", *,
       field: str | None = "", needs: str | None = None, can_require: bool = True) -> Column:
    return Column(key=key, header=header, group=group, field=key if field == "" else field,
                  width=width, help=help, needs=needs, can_require=can_require)


_P = "people"

#: Every column the form can have, in the form's order (``HIRE_FIELDS`` in
#: admin/src/pages/hrms/people/hire/hireFields.ts). Headers are the form's
#: labels; where a label repeats across sections ("Address", "Country") it
#: keeps its section in front.
ALL_COLUMNS: tuple[Column, ...] = (
    # Basic details.
    _c("Basic details", "first_name", "First name", 16, "As on their government ID."),
    _c("Basic details", "middle_name", "Middle name", 14),
    _c("Basic details", "last_name", "Last name", 16),
    _c("Basic details", "email", "Work email", 30, "Their sign-in. Must be unique in this company."),
    _c("Basic details", "phone", "Mobile number", 16),
    _c("Basic details", "employee_category", "Employee category", 18,
       "One of this company's employee categories. Blank means the default category.",
       field="employee_category_id"),
    _c("Basic details", "employee_code", "Employee ID", 14,
       "Blank issues the next ID from the category's series (or HR Settings)."),
    _c("Basic details", "joined_on", "Date of joining", 16, "A date, or YYYY-MM-DD / DD-MM-YYYY. Blank means today."),
    _c("Basic details", "status", "Status", 14, "Active or Pre-joining. Blank means Active."),
    # Personal.
    _c("Personal", "date_of_birth", "Date of birth", 15, "A date, or YYYY-MM-DD / DD-MM-YYYY.", needs=_P),
    _c("Personal", "gender", "Gender", 14, needs=_P),
    _c("Personal", "marital_status", "Marital status", 14, needs=_P),
    _c("Personal", "blood_group", "Blood group", 12, needs=_P),
    _c("Personal", "nationality", "Nationality", 14, needs=_P),
    _c("Personal", "father_name", "Father's / spouse's name", 22, "PF nomination and Form 11 ask for it.", needs=_P),
    _c("Personal", "disability_status", "Disability", 12, "Yes or No.", needs=_P),
    _c("Personal", "disability_type", "Disability type", 20, "Needed when Disability is Yes, e.g. Visual.",
       field="disability_status", needs=_P, can_require=False),
    _c("Personal", "personal_email", "Personal email", 26, "Kept apart from work email; it outlives employment.", needs=_P),
    _c("Personal", "alternate_phone", "Alternate phone", 16, needs=_P),
    _c("Personal", "emergency_name", "Emergency contact name", 22, needs=_P),
    _c("Personal", "emergency_relationship", "Emergency relationship", 18, needs=_P),
    _c("Personal", "emergency_phone", "Emergency contact phone", 18, needs=_P),
    # Address.
    _c("Address", "current_address", "Current address", 32, needs=_P),
    _c("Address", "current_country", "Current country", 14, "Two-letter code. Blank means IN.", needs=_P),
    _c("Address", "current_state", "Current state", 16, needs=_P),
    _c("Address", "current_city", "Current city", 16, needs=_P),
    _c("Address", "current_postal_code", "Current PIN / postal code", 16, needs=_P),
    _c("Address", "permanent_same", "Permanent same as current", 22,
       "Yes copies the current address. Blank means Yes unless a permanent address is filled in.",
       field=None, needs=_P),
    _c("Address", "permanent_address", "Permanent address", 32, needs=_P),
    _c("Address", "permanent_country", "Permanent country", 16, "Two-letter code. Blank means IN.", needs=_P),
    _c("Address", "permanent_state", "Permanent state", 16, needs=_P),
    _c("Address", "permanent_city", "Permanent city", 16, needs=_P),
    _c("Address", "permanent_postal_code", "Permanent PIN / postal code", 18, needs=_P),
    # Position in the organisation and employment terms.
    _c("Employment", "department", "Department", 20, "Must match a Department master by name.",
       field="department_id"),
    _c("Employment", "designation", "Designation", 20, "Must match a Designation master by name.",
       field="designation_id"),
    _c("Employment", "manager_email", "Reporting manager", 28,
       "Their work email: an existing employee, or someone else in this file.", field="manager_id"),
    _c("Employment", "employment_type", "Employment type", 16, needs=_P),
    _c("Employment", "grade", "Grade / band", 12, needs=_P),
    _c("Employment", "probation_months", "Probation (months)", 16, "0 if they join confirmed; up to 36.", needs=_P),
    _c("Employment", "notice_period_days", "Notice period (days)", 18, "Up to 365.", needs=_P),
    _c("Employment", "bgv_status", "Background verification", 20, needs=_P),
    # Attendance & shift.
    _c("Attendance", "attendance_type", "Attendance type", 16, "Office, Hybrid, Remote or Field.",
       field=None, needs=_P),
    _c("Attendance", "shift", "Shift", 18, "Must match a shift by name. Starts on the joining date.",
       field="shift_id"),
    _c("Attendance", "schedule", "Work schedule", 18, "Must match a work schedule by name. Blank means the company default.",
       field="schedule_id"),
    _c("Attendance", "attendance_methods", "Attendance Settings", 26,
       "Manual Attendance, Site / Geofencing Based, Biometric Attendance — several separated by commas. Blank means any method.",
       needs=_P),
    _c("Attendance", "work_location", "Work location", 16, needs=_P),
    _c("Attendance", "allowed_ips", "IP address", 20,
       "Only with Manual Attendance: the office Wi-Fi's public IP. Several separated by commas; a range like 10.0.0.0/24 works too.",
       needs=_P),
    # Salary & statutory.
    _c("Salary", "gross_monthly", "Monthly gross (₹)", 16,
       "Rupees a month. Saved as the joining salary over every active earning pay component (fixed-amount components are left out).",
       needs="payroll"),
    _c("Salary", "salary_from", "Salary effective from", 16, "A date. Blank means the joining date.",
       needs="payroll"),
    _c("Statutory", "pan", "PAN", 14, "10 characters, e.g. ABCDE1234F. Stored encrypted.", needs=_P),
    _c("Statutory", "aadhaar", "Aadhaar", 16, "12 digits; spaces are fine. Stored encrypted.", needs=_P),
    _c("Statutory", "uan", "UAN", 16, needs=_P),
    _c("Statutory", "pf_number", "PF number", 18, needs=_P),
    _c("Statutory", "esi_number", "ESI number", 16, needs=_P),
    _c("Statutory", "lwf_applicable", "LWF applicable", 14, "Yes or No.", needs=_P),
    # Bank account.
    _c("Bank", "bank_account_name", "Account holder name", 22, "Blank means the employee's name.", needs=_P),
    _c("Bank", "bank_account", "Account number", 20, "Stored encrypted. Format the cell as Text so Excel keeps leading zeros.", needs=_P),
    _c("Bank", "bank_ifsc", "IFSC", 14, "11 characters, e.g. HDFC0001234.", needs=_P),
    _c("Bank", "bank_name", "Bank name", 18, needs=_P),
    _c("Bank", "bank_branch", "Bank branch", 16, needs=_P),
    # Access & role.
    _c("Access", "role", "Role", 18, "One of this company's roles. Blank means Employee.", field="role_id"),
)

# ------------------------------------------------------------ form settings --

FORM_KEY = "employee-form"
#: Mirrors hireFields.ts: `fixed` fields are always mandatory, `initial` is the
#: mode before anybody changes it, `optionalOnly` can never be mandatory.
_FIXED_FIELDS = {"first_name", "email"}
_INITIAL_MODES = {"joined_on": "mandatory", "role_id": "mandatory"}
_OPTIONAL_ONLY = {"salary_from"}
_MODES = ("show", "mandatory", "hide")


def form_modes(db: Session, org_id) -> dict[str, str]:
    """The company's Show / Mandatory / Hide choices for the Add employee form."""
    row = db.get(FormSetting, (org_id, FORM_KEY))
    modes = (row.prefs or {}).get("modes") if row is not None else None
    return {str(k): v for k, v in modes.items() if v in _MODES} if isinstance(modes, dict) else {}


def mode_of(field_key: str | None, modes: dict[str, str]) -> str:
    if field_key is None:
        return "show"
    if field_key in _FIXED_FIELDS:
        return "mandatory"
    mode = modes.get(field_key) or _INITIAL_MODES.get(field_key, "show")
    if mode == "mandatory" and field_key in _OPTIONAL_ONLY:
        return "show"
    return mode


def columns_for(modes: dict[str, str] | None = None) -> tuple[Column, ...]:
    """The columns as this company's form shows them: hidden fields left out,
    mandatory ones marked required."""
    modes = modes or {}
    out = []
    for col in ALL_COLUMNS:
        mode = mode_of(col.field, modes)
        if mode == "hide":
            continue
        out.append(replace(col, required=mode == "mandatory" and col.can_require))
    return tuple(out)


#: The columns of a company that has not changed the form's settings.
COLUMNS: tuple[Column, ...] = columns_for({})

_GROUP_FILLS = {
    "Basic details": "0F3D66", "Personal": "275D8C", "Address": "2F6F73", "Employment": "8A5A1F",
    "Attendance": "4A5568", "Salary": "1F6B4A", "Statutory": "6B4E9A", "Bank": "5B6B2F",
    "Access": "7A2E3B",
}
_PROFILE_KEYS = (
    "date_of_birth", "gender", "marital_status", "blood_group", "nationality", "father_name",
    "disability_status", "disability_type", "personal_email", "alternate_phone", "emergency_name",
    "emergency_relationship", "emergency_phone", "current_address", "current_city", "current_state",
    "current_postal_code", "current_country", "permanent_address", "permanent_city",
    "permanent_state", "permanent_postal_code", "permanent_country", "pan", "aadhaar", "uan",
    "pf_number", "esi_number", "lwf_applicable", "bank_name", "bank_branch", "bank_ifsc",
    "bank_account", "bank_account_name",
)
_EMPLOYMENT_KEYS = ("employment_type", "work_location", "grade", "attendance_type",
                    "attendance_methods", "allowed_ips", "probation_months",
                    "notice_period_days", "bgv_status")
#: Never written to an export: stored encrypted, shown masked.
_SECRET = {"pan", "aadhaar", "bank_account"}
_DATE_KEYS = {"joined_on", "date_of_birth", "salary_from"}
_TEXT_KEYS = {"phone", "alternate_phone", "emergency_phone", "aadhaar", "bank_account", "uan",
              "pf_number", "esi_number", "current_postal_code", "permanent_postal_code",
              "employee_code"}

_HEADER_FONT = Font(bold=True, color="FFFFFF")
_EXAMPLE_FONT = Font(italic=True, color="7A8794")


def _norm(text: object) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(text or "").lower()).strip()


#: Headers of earlier sample files and exports, still read.
_OLD_HEADERS = {
    "Mobile": "phone", "Current PIN code": "current_postal_code",
    "Permanent PIN code": "permanent_postal_code", "Manager email": "manager_email",
    "Emergency phone": "emergency_phone", "Monthly gross": "gross_monthly",
}
_HEADER_KEYS = ({_norm(h): k for h, k in _OLD_HEADERS.items()}
                | {_norm(c.header): c.key for c in ALL_COLUMNS}
                | {_norm(c.key): c.key for c in ALL_COLUMNS})


def _ckey(text: object) -> str:
    """Like _norm, but keeps + and - and drops spaces: "O+" and "O-" are
    different blood groups, and "B +" is still B+."""
    return re.sub(r"[^a-z0-9+\-]+", "", str(text or "").lower())


def _choice_index(pairs: list[tuple[str, str]]) -> dict[str, str]:
    """Typed text to stored value. The exact form first; the looser _norm form
    ("pre joining" for "Pre-joining") only where it points at one value."""
    exact = {_ckey(v): v for v, _ in pairs} | {_ckey(label): v for v, label in pairs}
    loose: dict[str, set[str]] = {}
    for v, label in pairs:
        for k in (_norm(v), _norm(label)):
            loose.setdefault(k, set()).add(v)
    return {k: next(iter(vs)) for k, vs in loose.items() if len(vs) == 1} | exact


_CHOICE_FROM = {key: _choice_index(pairs) for key, pairs in CHOICES.items()}
#: "Manual", "Site", "Geofencing" and "Biometric" are what people type.
_METHOD_FROM = _choice_index(METHODS) | {"manual": "manual", "site": "site", "geofencing": "site",
                                         "geofence": "site", "biometric": "biometric"}
_METHOD_LABEL = dict(METHODS)

#: Checked exactly as the create-employee endpoint checks it, so the import never
#: passes an address the API would then refuse, or refuses one it would take.
_EMAIL = TypeAdapter(EmailStr)

#: The four built-in levels by the names people type, for a company that has
#: not yet opened the Roles screen (where named roles are first created).
_LEVELS = {"employee": "employee", "standard": "employee", "staff": "employee",
           "manager": "manager", "administrator": "admin", "admin": "admin"}


@dataclass
class Lookups:
    departments: dict[str, Department]
    designations: dict[str, Designation]
    roles: dict[str, OrgRole]
    shifts: dict[str, Shift]
    users_by_email: dict[str, User]
    codes: set[str]
    categories: dict[str, EmployeeCategory] = field(default_factory=dict)
    schedules: dict[str, WorkSchedule] = field(default_factory=dict)
    #: The active earning pay components a salary from the file is made of.
    earnings: list[PayComponent] = field(default_factory=list)

    @property
    def default_category(self) -> EmployeeCategory | None:
        return next((c for c in self.categories.values() if c.is_default), None)

    @property
    def default_schedule(self) -> WorkSchedule | None:
        return next((s for s in self.schedules.values() if s.is_default), None)


def lookups(db: Session, org_id) -> Lookups:
    def by_name(model):
        rows = db.scalars(select(model).where(model.org_id == org_id)).all()
        return {_norm(r.name): r for r in rows}

    roles = {
        _norm(r.name): r
        for r in db.scalars(select(OrgRole).where(OrgRole.org_id == org_id)).all()
        if r.base_role != "owner"
    }
    users = db.scalars(select(User).where(User.org_id == org_id)).all()
    categories = db.scalars(
        select(EmployeeCategory).where(EmployeeCategory.org_id == org_id,
                                       EmployeeCategory.is_active.is_(True))
        .order_by(EmployeeCategory.sort_order, EmployeeCategory.name)
    ).all()
    earnings = db.scalars(
        select(PayComponent).where(PayComponent.org_id == org_id, PayComponent.is_active.is_(True),
                                   PayComponent.kind == "earning")
        .order_by(PayComponent.sort_order, PayComponent.code)
    ).all()
    return Lookups(
        departments=by_name(Department),
        designations=by_name(Designation),
        roles=roles,
        shifts=by_name(Shift),
        users_by_email={u.email.lower(): u for u in users},
        codes={u.employee_code.lower() for u in users if u.employee_code},
        categories={_norm(c.name): c for c in categories},
        schedules=by_name(WorkSchedule),
        # A fixed component needs a per-person amount the file has no column for.
        earnings=[c for c in earnings if c.calculation != "fixed"],
    )


# --------------------------------------------------------------------- write --


def _col(cols: tuple[Column, ...], key: str) -> int | None:
    return next((i for i, c in enumerate(cols, start=1) if c.key == key), None)


def _sheet_header(ws, cols: tuple[Column, ...]) -> None:
    """Row 1: the section bands. Row 2: the column headers. Data from row 3."""
    start = 1
    for group in dict.fromkeys(c.group for c in cols):
        span = sum(1 for c in cols if c.group == group)
        fill = PatternFill("solid", fgColor=_GROUP_FILLS.get(group, "0F3D66"))
        ws.cell(row=1, column=start, value=group.upper())
        if span > 1:
            ws.merge_cells(start_row=1, start_column=start, end_row=1, end_column=start + span - 1)
        for i in range(start, start + span):
            ws.cell(row=1, column=i).fill = fill
            head = ws.cell(row=2, column=i)
            head.fill = fill
        ws.cell(row=1, column=start).font = _HEADER_FONT
        ws.cell(row=1, column=start).alignment = Alignment(horizontal="left", vertical="center", indent=1)
        start += span
    for i, col in enumerate(cols, start=1):
        cell = ws.cell(row=2, column=i, value=f"{col.header} *" if col.required else col.header)
        cell.font = _HEADER_FONT
        cell.alignment = Alignment(vertical="center", wrap_text=True)
        ws.column_dimensions[get_column_letter(i)].width = col.width
    ws.row_dimensions[1].height = 20
    ws.row_dimensions[2].height = 30
    ws.freeze_panes = "C3"


def _to_bytes(wb: Workbook) -> bytes:
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def _format_cells(ws, cols: tuple[Column, ...], first_row: int, last_row: int) -> None:
    # Text, so Excel keeps leading zeros on accounts and PINs and does not turn
    # a 12-digit Aadhaar into 1.23457E+11.
    for keys, fmt in ((_DATE_KEYS, "yyyy-mm-dd"), (_TEXT_KEYS, "@")):
        for key in keys:
            at = _col(cols, key)
            if at is None:
                continue
            letter = get_column_letter(at)
            for r in range(first_row, last_row + 1):
                ws[f"{letter}{r}"].number_format = fmt


def template(lk: Lookups, cols: tuple[Column, ...] = COLUMNS) -> bytes:
    """The sample file: section bands, headers, one example row, drop-downs and instructions."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Employees"
    _sheet_header(ws, cols)
    _format_cells(ws, cols, 3, MAX_ROWS + 2)

    def first(table: dict, prefer=None) -> str:
        """This company's own master (its default when it has one), so the demo row
        imports as it stands; blank when the company has none set up yet."""
        if prefer is not None:
            return prefer.name
        return sorted(r.name for r in table.values())[0] if table else ""

    # A real, active colleague as the manager, and an Employee ID nobody has.
    colleagues = sorted(e for e, u in lk.users_by_email.items() if e != EXAMPLE_EMAIL and getattr(u, "is_active", True))
    demo_code = next(f"EMP-{n:04d}" for n in range(9001, 99999) if f"emp-{n:04d}" not in lk.codes)

    # One demo employee, every column filled in. Disability type stays blank
    # because the example has no disability (the form only asks it on Yes).
    example = {
        "first_name": "Rahul", "middle_name": "Kumar", "last_name": "Sharma", "email": EXAMPLE_EMAIL,
        "phone": "9876543210", "employee_category": first(lk.categories, lk.default_category),
        "employee_code": demo_code, "joined_on": date.today(), "status": "Active",
        "date_of_birth": date(1995, 6, 15), "gender": "Male",
        "marital_status": "Single", "blood_group": "B+", "nationality": "Indian",
        "father_name": "Suresh Sharma", "disability_status": "No",
        "personal_email": "rahul.personal@example.com", "alternate_phone": "9123456780",
        "emergency_name": "Suresh Sharma", "emergency_relationship": "Father",
        "emergency_phone": "9876500000", "current_address": "12 MG Road",
        "current_country": "IN", "current_state": "Maharashtra", "current_city": "Pune",
        "current_postal_code": "411001", "permanent_same": "Yes",
        "permanent_address": "12 MG Road", "permanent_country": "IN",
        "permanent_state": "Maharashtra", "permanent_city": "Pune", "permanent_postal_code": "411001",
        "department": first(lk.departments), "designation": first(lk.designations),
        "manager_email": colleagues[0] if colleagues else "",
        "employment_type": "Full-time", "grade": "L2",
        "probation_months": 6, "notice_period_days": 30, "bgv_status": "Pending",
        "attendance_type": "Office", "shift": first(lk.shifts),
        "schedule": first(lk.schedules, lk.default_schedule),
        "attendance_methods": "Manual Attendance", "work_location": "Pune office",
        "allowed_ips": "192.168.1.10", "gross_monthly": 50000, "salary_from": date.today(),
        "pan": "ABCDE1234F", "aadhaar": "123456789012", "uan": "100200300400",
        "pf_number": "MHPUN00123450000012345", "esi_number": "3100123456", "lwf_applicable": "No",
        "bank_account_name": "Rahul Sharma", "bank_account": "50100012345678",
        "bank_ifsc": "HDFC0001234", "bank_name": "HDFC Bank", "bank_branch": "MG Road",
        "role": next((r.name for k, r in lk.roles.items() if k == "employee"), first(lk.roles)) or "Employee",
    }
    for i, col in enumerate(cols, start=1):
        cell = ws.cell(row=3, column=i, value=example.get(col.key) or None)
        cell.font = _EXAMPLE_FONT

    # Drop-downs, fed from a hidden sheet so long master lists fit.
    lists = wb.create_sheet("Lists")
    lists.sheet_state = "hidden"
    options: dict[str, list[str]] = {k: [label for _, label in v] for k, v in CHOICES.items()}
    options |= {
        "employee_category": [c.name for c in lk.categories.values()],
        "attendance_methods": [label for _, label in METHODS],
        "role": sorted(r.name for r in lk.roles.values()) or ["Employee", "Manager", "Administrator"],
        "department": sorted(d.name for d in lk.departments.values()),
        "designation": sorted(d.name for d in lk.designations.values()),
        "shift": sorted(s.name for s in lk.shifts.values()),
        "schedule": sorted(s.name for s in lk.schedules.values()),
    }
    n = 0
    for key, values in options.items():
        target = _col(cols, key)
        if not values or target is None:
            continue
        n += 1
        letter = get_column_letter(n)
        lists.cell(row=1, column=n, value=key)
        for r, value in enumerate(values, start=2):
            lists.cell(row=r, column=n, value=value)
        dv = DataValidation(type="list", formula1=f"=Lists!${letter}$2:${letter}${len(values) + 1}",
                            allow_blank=True, showErrorMessage=False)
        dv.add(f"{get_column_letter(target)}3:{get_column_letter(target)}{MAX_ROWS + 2}")
        ws.add_data_validation(dv)

    guide = wb.create_sheet("Instructions")
    guide.column_dimensions["A"].width = 16
    guide.column_dimensions["B"].width = 28
    guide.column_dimensions["C"].width = 10
    guide.column_dimensions["D"].width = 70
    guide.append(["How to fill this file"])
    guide["A1"].font = Font(bold=True, size=13)
    guide.append([])
    for line in (
        "One employee per row on the Employees sheet, from row 3. Columns marked * are required; "
        "everything else is optional and can be filled in later on the employee's record.",
        "The columns are the Add employee form's fields, as that form is set up for this company.",
        f"Row 3 is an example ({EXAMPLE_EMAIL}). It is skipped if left as it is — type over it or below it.",
        "Columns with a drop-down only accept those values. Employee category, Department, Designation, "
        "Shift, Work schedule and Role must already be set up in the app.",
        "Nothing is saved until you check the file and press Import — rows with problems are listed "
        "with the reason and left out.",
        "Assets and documents are not in this file; add them on the employee's record after the import.",
        f"Up to {MAX_ROWS} employees per file.",
    ):
        guide.append([line])
        guide.merge_cells(start_row=guide.max_row, start_column=1, end_row=guide.max_row, end_column=4)
    guide.append([])
    guide.append(["Section", "Column", "Required", "What to enter"])
    for c in (guide.cell(row=guide.max_row, column=i) for i in range(1, 5)):
        c.font = Font(bold=True)
    for col in cols:
        choices = CHOICES.get(col.key)
        what = col.help
        if choices and not what:
            what = "One of: " + ", ".join(label for _, label in choices) + "."
        guide.append([col.group, col.header, "Yes" if col.required else "", what])
    for row in guide.iter_rows(min_row=3):
        for cell in row:
            cell.alignment = Alignment(wrap_text=True, vertical="top")
    return _to_bytes(wb)


def extras_for(db: Session, org_id, people: list[User], *, payroll: bool) -> dict:
    """Per person, what is not on the user or the HR record: the shift in force
    (from the joining date for somebody who has not joined yet) and, for a
    reader allowed to see salaries, the current monthly gross."""
    from app.services.attendance import ShiftResolver

    ids = [u.id for u in people]
    shifts = ShiftResolver(db, org_id, ids)
    today = date.today()
    out: dict = {}
    for u in people:
        shift = shifts.shift_for(u.id, max(today, u.joined_on or today))
        out[u.id] = {"shift": shift.name if shift else None}
    if payroll and ids:
        for s in db.scalars(select(SalaryStructure).where(
                SalaryStructure.user_id.in_(ids), SalaryStructure.effective_to.is_(None))).all():
            out[s.user_id]["gross_monthly"] = s.gross_monthly / 100
            out[s.user_id]["salary_from"] = s.effective_from
    return out


def _row_values(u: User, lk: Lookups, managers: dict, profile: EmployeeProfile | None,
                extra: dict | None) -> dict[str, object]:
    """One person, by column key, as the sheet shows it. Secrets are not read."""
    first, middle, last = split_name(u.full_name)
    manager = managers.get(u.manager_id)
    role = {r.id: r.name for r in lk.roles.values()}
    schedule = next((s.name for s in lk.schedules.values() if s.id == u.schedule_id), None)
    values: dict[str, object] = {
        "full_name": u.full_name,
        "first_name": first, "middle_name": middle, "last_name": last, "email": u.email,
        "phone": u.phone, "employee_category": u.employee_category_name,
        "employee_code": u.employee_code, "joined_on": u.joined_on,
        "status": STATUS_LABELS.get(u.status or "active", u.status),
        "department": next((d.name for d in lk.departments.values() if d.id == u.department_id), None),
        "designation": next((d.name for d in lk.designations.values() if d.id == u.designation_id), None),
        "manager_email": manager.email if manager else None,
        "manager_name": manager.full_name if manager else None,
        "schedule": schedule,
        "role": role.get(u.role_id) or (u.role or "").capitalize(),
        **(extra or {}),
    }
    if profile is None:
        return values
    label = {k: dict(v) for k, v in CHOICES.items()}
    for key in (*_PROFILE_KEYS, *_EMPLOYMENT_KEYS):
        if key in _SECRET:
            continue
        value = getattr(profile, key, None)
        if key == "lwf_applicable":
            value = None if value is None else ("Yes" if value else "No")
        elif key == "attendance_methods":
            value = ", ".join(_METHOD_LABEL.get(m, m) for m in (value or "").split(",") if m) or None
        elif isinstance(value, str):
            value = label.get(key, {}).get(value, value)
        values[key] = value
    return values


def export(people: list[User], lk: Lookups, managers: dict, profiles: dict,
           cols: tuple[Column, ...] = COLUMNS, extras: dict | None = None) -> bytes:
    """Every employee given, in the import's own columns. PAN, Aadhaar and bank
    account are left blank — see the module docstring."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Employees"
    _sheet_header(ws, cols)
    _format_cells(ws, cols, 3, len(people) + 2)
    extras = extras or {}
    for r, u in enumerate(people, start=3):
        values = _row_values(u, lk, managers, profiles.get(u.id), extras.get(u.id))
        for i, col in enumerate(cols, start=1):
            value = None if col.key in _SECRET else values.get(col.key)
            ws.cell(row=r, column=i, value=value if value not in ("", None) else None)
    ws.auto_filter.ref = f"A2:{get_column_letter(len(cols))}{max(2, len(people) + 2)}"
    return _to_bytes(wb)


def split_name(full: str) -> tuple[str, str, str]:
    parts = (full or "").split()
    if len(parts) <= 1:
        return (parts[0] if parts else "", "", "")
    if len(parts) == 2:
        return parts[0], "", parts[1]
    return parts[0], " ".join(parts[1:-1]), parts[-1]


# ---------------------------------------------------------------------- read --


class FileRefused(ValueError):
    """The upload cannot be read at all — as opposed to a row that is wrong."""


def read_rows(content: bytes, filename: str,
              cols: tuple[Column, ...] = COLUMNS) -> list[tuple[int, dict[str, object]]]:
    """(sheet row number, {column key: raw value}) for every non-empty row.

    The header row is found rather than assumed: the sample has a band of
    section names above it, and a hand-made file may not. Columns that are not
    in ``cols`` (unknown, or a field this company's form hides) are ignored.
    """
    if len(content) > MAX_BYTES:
        raise FileRefused(f"The file is larger than {MAX_BYTES // (1024 * 1024)} MB.")
    name = (filename or "").lower()
    if name.endswith(".csv"):
        text = content.decode("utf-8-sig", errors="replace")
        table = list(csv.reader(io.StringIO(text)))
    elif name.endswith((".xlsx", ".xlsm")):
        try:
            wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        except Exception as exc:  # openpyxl raises a zoo of types for a bad file
            raise FileRefused("That file could not be opened as an Excel workbook.") from exc
        ws = wb["Employees"] if "Employees" in wb.sheetnames else wb.worksheets[0]
        table = [list(r) for r in ws.iter_rows(values_only=True)]
    else:
        raise FileRefused("Upload the sample .xlsx file (or a .csv with the same columns).")

    if not table:
        raise FileRefused("The file is empty.")
    header_at = next(
        (i for i, r in enumerate(table[:5]) if "email" in [_HEADER_KEYS.get(_norm(h)) for h in r]),
        None,
    )
    if header_at is None:
        raise FileRefused(
            "Could not find the column headers from the sample file — the row with "
            "First name and Work email."
        )
    active = {c.key for c in cols}
    keys = [k if k in active else None for k in (_HEADER_KEYS.get(_norm(h)) for h in table[header_at])]
    missing = [c.header for c in ALL_COLUMNS if c.field in _FIXED_FIELDS and c.key not in keys]
    if missing:
        raise FileRefused("The header row is missing: " + ", ".join(missing) + ".")

    rows: list[tuple[int, dict[str, object]]] = []
    for number, raw in enumerate(table[header_at + 1:], start=header_at + 2):
        values = {k: v for k, v in zip(keys, raw) if k}
        if all(v is None or str(v).strip() == "" for v in values.values()):
            continue
        rows.append((number, values))
    if len(rows) > MAX_ROWS:
        raise FileRefused(f"The file has {len(rows)} employees; the limit is {MAX_ROWS} per file.")
    return rows


def _text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)  # a phone number Excel stored as 9876543210.0
    if isinstance(value, (datetime, date)):
        return value.isoformat()[:10]
    return str(value).strip()


def _date(value: object) -> date | None:
    if value is None or _text(value) == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = _text(value)
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d", "%d.%m.%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    raise ValueError(f"“{text}” is not a date — use YYYY-MM-DD")


_HEADER_BY_KEY = {c.key: c.header for c in ALL_COLUMNS}


def _schema_errors(exc: ValidationError) -> list[str]:
    """Pydantic's errors, named by the sheet's own column headers."""
    out = []
    for err in exc.errors():
        key = str(err["loc"][0]) if err.get("loc") else ""
        message = err.get("msg", "is not valid").removeprefix("Value error, ")
        out.append(f"{_HEADER_BY_KEY.get(key, key)}: {message}.")
    return out


@dataclass
class Checked:
    row: int
    name: str
    email: str
    errors: list[str] = field(default_factory=list)
    skipped: str | None = None
    #: Ready-to-create account fields, for the rows with no errors.
    values: dict = field(default_factory=dict)
    profile: EmployeeProfileIn | None = None
    employment: EmploymentIn | None = None
    probation_months: int = 0
    shift_id: object = None
    #: The joining salary, made the way the form makes it.
    salary: StructureIn | None = None
    manager_email: str | None = None
    #: Set at import when the account was created but a later step failed.
    warnings: list[str] = field(default_factory=list)

    @property
    def state(self) -> str:
        return "skipped" if self.skipped else ("error" if self.errors else "ready")


#: Mandatory fields the form fills in itself, so a blank cell takes the same
#: value instead of being refused: joining date today, Active, role Employee,
#: country IN.
_FORM_FILLS = {"joined_on", "status", "role", "current_country", "permanent_country"}


def check(rows: list[tuple[int, dict]], lk: Lookups, cols: tuple[Column, ...] = COLUMNS, *,
          can_people: bool = True, can_payroll: bool = True) -> list[Checked]:
    """Every row, resolved and validated. Nothing is written."""
    seen_emails: dict[str, int] = {}
    seen_codes: dict[str, int] = {}
    in_file = {_text(v.get("email")).lower() for _, v in rows if _text(v.get("email"))}
    out: list[Checked] = []

    for number, v in rows:
        first = _text(v.get("first_name"))
        middle = _text(v.get("middle_name"))
        last = _text(v.get("last_name"))
        name = " ".join(p for p in (first, middle, last) if p)
        email = _text(v.get("email")).lower()
        item = Checked(row=number, name=name, email=email)
        out.append(item)

        if email == EXAMPLE_EMAIL:
            item.skipped = "The sample row — left as it was."
            continue

        if not first:
            item.errors.append("First name is required.")
        if not email:
            item.errors.append("Work email is required.")
        else:
            try:
                _EMAIL.validate_python(email)
            except ValidationError:
                item.errors.append(f"“{email}” is not a valid email address.")
            if email in lk.users_by_email:
                item.errors.append("An employee with this email already exists.")
            if email in seen_emails:
                item.errors.append(f"The same email is on row {seen_emails[email]} too.")
            seen_emails.setdefault(email, number)

        # "Permanent same as current": the form's box starts ticked, so a blank
        # cell means Yes unless a permanent address was filled in.
        same_text = _text(v.get("permanent_same"))
        permanent_given = any(_text(v.get(f"permanent_{p}"))
                              for p in ("address", "city", "state", "postal_code"))
        same_guess = (_CHOICE_FROM["permanent_same"].get(_ckey(same_text)) == "yes"
                      if same_text else not permanent_given)

        # The form's Mandatory: a blank cell is refused, unless the form would
        # have filled it in or would not have shown the field to this person.
        for col in cols:
            if not col.required or col.key in ("first_name", "email") or col.key in _FORM_FILLS:
                continue
            if _text(v.get(col.key)):
                continue
            if col.key == "employee_category" and lk.default_category is not None:
                continue
            if col.key == "schedule" and lk.default_schedule is not None:
                continue
            if col.key.startswith("permanent_") and same_guess:
                continue
            if (col.needs == _P and not can_people) or (col.needs == "payroll" and not (can_payroll and lk.earnings)):
                continue
            item.errors.append(f"{col.header} is required.")

        code = _text(v.get("employee_code"))
        if code:
            if code.lower() in lk.codes:
                item.errors.append(f"Employee ID {code} is already in use.")
            if code.lower() in seen_codes:
                item.errors.append(f"Employee ID {code} is on row {seen_codes[code.lower()]} too.")
            seen_codes.setdefault(code.lower(), number)

        def when(key: str) -> date | None:
            try:
                return _date(v.get(key))
            except ValueError as exc:
                item.errors.append(f"{_HEADER_BY_KEY[key]}: {exc}.")
                return None

        joined = when("joined_on") or date.today()

        def choice(key: str) -> str | None:
            text = _text(v.get(key))
            if not text:
                return None
            found = _CHOICE_FROM[key].get(_ckey(text)) or _CHOICE_FROM[key].get(_norm(text))
            if found is None:
                labels = ", ".join(label for _, label in CHOICES[key])
                item.errors.append(f"{_HEADER_BY_KEY[key]} “{text}” — use one of: {labels}.")
            return found

        status = choice("status") or "active"

        def pick(key: str, table: dict, what: str):
            text = _text(v.get(key))
            if not text:
                return None
            found = table.get(_norm(text))
            if found is None:
                item.errors.append(f"{what} “{text}” is not set up — add it in the app first.")
            return found

        category = pick("employee_category", lk.categories, "Employee category")
        if category is None and not _text(v.get("employee_category")):
            category = lk.default_category  # the form starts on the default category
        department = pick("department", lk.departments, "Department")
        designation = pick("designation", lk.designations, "Designation")
        shift = pick("shift", lk.shifts, "Shift")
        schedule = pick("schedule", lk.schedules, "Work schedule")

        role_text = _text(v.get("role"))
        role = lk.roles.get(_norm(role_text)) if role_text else lk.roles.get("employee")
        level = role.base_role if role else _LEVELS.get(_norm(role_text) or "employee")
        if role_text and role is None and level is None:
            if _norm(role_text) == "owner":
                item.errors.append("Nobody can be imported as the Owner.")
            else:
                item.errors.append(f"Role “{role_text}” is not one of this company's roles.")

        manager = _text(v.get("manager_email")).lower()
        if manager:
            if manager == email:
                item.errors.append("An employee cannot be their own manager.")
            elif manager not in lk.users_by_email and manager not in in_file:
                item.errors.append(f"Manager {manager} is not an employee and is not in this file.")
            item.manager_email = manager

        # The HR record: built and validated with the record's own schemas.
        profile: dict[str, object] = {}
        for key in _PROFILE_KEYS:
            if key == "date_of_birth":
                dob = when("date_of_birth")
                if dob:
                    profile[key] = dob
                continue
            if key in CHOICES:
                found = choice(key)
                if found:
                    profile[key] = (found == "yes") if key == "lwf_applicable" else found
                continue
            text = _text(v.get(key))
            if text:
                profile[key] = text
        if profile.get("disability_status") == "yes":
            if not profile.get("disability_type"):
                item.errors.append("Disability type: say which disability, since Disability is Yes.")
        else:
            profile.pop("disability_type", None)
        for side in ("current", "permanent"):
            if profile.get(f"{side}_address") or profile.get(f"{side}_city"):
                profile[f"{side}_country"] = str(profile.get(f"{side}_country") or "IN").upper()
            else:
                profile.pop(f"{side}_country", None)
        same = (choice("permanent_same") == "yes") if same_text else not permanent_given
        if same:
            for part in ("address", "city", "state", "postal_code", "country"):
                profile.pop(f"permanent_{part}", None)
                if profile.get(f"current_{part}"):
                    profile[f"permanent_{part}"] = profile[f"current_{part}"]
        if profile.get("bank_account") and not profile.get("bank_account_name"):
            profile["bank_account_name"] = name

        employment: dict[str, object] = {}
        for key in _EMPLOYMENT_KEYS:
            if key in CHOICES:
                found = choice(key)
                if found:
                    employment[key] = found
                continue
            text = _text(v.get(key))
            if not text:
                continue
            if key in ("probation_months", "notice_period_days"):
                try:
                    employment[key] = int(float(text))
                except ValueError:
                    item.errors.append(f"{_HEADER_BY_KEY[key]}: “{text}” is not a number.")
                    continue
            elif key == "attendance_methods":
                methods = []
                for part in re.split(r"[,;\n]+", text):
                    if not part.strip():
                        continue
                    found = _METHOD_FROM.get(_ckey(part)) or _METHOD_FROM.get(_norm(part))
                    if found is None:
                        item.errors.append(
                            f"Attendance Settings “{part.strip()}” — use "
                            + ", ".join(label for _, label in METHODS) + ".")
                    elif found not in methods:
                        methods.append(found)
                if methods:
                    employment[key] = ",".join(m for m, _ in METHODS if m in methods)
            else:
                employment[key] = text
        # As on the form: the IP check belongs to manual attendance only.
        if "manual" not in str(employment.get("attendance_methods") or "").split(","):
            employment.pop("allowed_ips", None)
        months = int(employment.get("probation_months") or 0)
        if months > 0:
            employment["probation_end_on"] = _add_months(joined, months)

        if (profile or employment) and not can_people:
            item.errors.append(
                "Personal, statutory, bank and employment columns need the "
                "“See and edit HR records” permission. Clear them, or ask someone who has it."
            )
        try:
            item.profile = EmployeeProfileIn(**profile) if profile else None
        except ValidationError as exc:
            item.errors.extend(_schema_errors(exc))
        try:
            item.employment = EmploymentIn(**employment) if employment else None
        except ValidationError as exc:
            item.errors.extend(_schema_errors(exc))

        item.salary = _salary(item, v, lk, joined, when, can_payroll)

        item.probation_months = months
        item.shift_id = shift.id if shift else None
        item.values = {
            "email": email,
            "full_name": name,
            "phone": _text(v.get("phone")) or None,
            "employee_code": code or None,
            "employee_category_id": category.id if category else None,
            "joined_on": joined,
            "status": status,
            "role": level or "employee",
            "role_id": role.id if role else None,
            "department_id": department.id if department else None,
            "designation_id": designation.id if designation else None,
            "schedule_id": schedule.id if schedule else None,
            "timezone": "Asia/Kolkata",
        }
    return out


def _salary(item: Checked, v: dict, lk: Lookups, joined: date, when, can_payroll: bool) -> StructureIn | None:
    """Monthly gross, as the form saves it: one joining structure over every
    active earning component, from the effective date (or the joining date)."""
    text = _text(v.get("gross_monthly")).replace(",", "").replace("₹", "").strip()
    start = when("salary_from")
    if not text:
        return None
    try:
        rupees = float(text)
    except ValueError:
        item.errors.append(f"Monthly gross (₹): “{text}” is not a number.")
        return None
    if not can_payroll:
        item.errors.append("Monthly gross needs the payroll permission. Clear it, or ask someone who has it.")
        return None
    if not lk.earnings:
        item.errors.append("Monthly gross: no pay components are set up yet — add them in "
                           "Payroll → Pay components first.")
        return None
    paise = round(rupees * 100)
    if paise <= 0 or paise > MAX_MONTHLY_PAISE:
        item.errors.append("Monthly gross (₹) must be more than zero.")
        return None
    from app.services.payroll import PayrollError, resolve

    try:
        resolve(lk.earnings, gross_monthly=paise, fixed_amounts={})
    except PayrollError as exc:
        item.errors.append(f"Monthly gross (₹): {exc.message}")
        return None
    return StructureIn(effective_from=start or joined, gross_monthly=paise,
                       components=[{"component_id": c.id} for c in lk.earnings],
                       reason="Joining salary")


def _add_months(start: date, months: int) -> date:
    month = start.month - 1 + months
    year = start.year + month // 12
    month = month % 12 + 1
    days = [31, 29 if year % 4 == 0 and (year % 100 or year % 400 == 0) else 28,
            31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
    return date(year, month, min(start.day, days))


def profiles_for(db: Session, user_ids: list) -> dict:
    if not user_ids:
        return {}
    rows = db.scalars(select(EmployeeProfile).where(EmployeeProfile.user_id.in_(user_ids))).all()
    return {p.user_id: p for p in rows}


# -------------------------------------------------------------------- report --
#
# The import/export above is a round-trip format: every column, in the import's
# own shape. A *report* is different: the reader picks the columns they need
# (name and PF number for the PF office, name and bank details for the bank) and
# gets only those, in that order. It offers the same fields — the form's — plus
# the whole name in one column. PAN, Aadhaar and the bank account are written
# masked to the last four characters, the same way every screen shows them.

#: Report key and header where they differ from the sheet's: a report names the
#: manager rather than giving their email, and says the secrets are masked.
_REPORT_AS = {
    "manager_email": ("manager_name", "Reporting manager"),
    "pan": ("pan", "PAN (masked)"),
    "aadhaar": ("aadhaar", "Aadhaar (masked)"),
    "bank_account": ("bank_account", "Account number (masked)"),
}
#: A choice on the form, not a stored value.
_REPORT_SKIP = {"permanent_same"}


def report_columns(modes: dict[str, str] | None = None, *, payroll: bool = True) -> list[tuple[str, str, str]]:
    """(key, header, group) the report can contain, in the form's order."""
    out = [("full_name", "Employee name", "Basic details")]
    for col in columns_for(modes):
        if col.key in _REPORT_SKIP or (col.needs == "payroll" and not payroll):
            continue
        key, header = _REPORT_AS.get(col.key, (col.key, col.header))
        out.append((key, header, col.group))
    return out


REPORT_COLUMNS: tuple[tuple[str, str, str], ...] = tuple(report_columns())
REPORT_KEYS = {k for k, _, _ in REPORT_COLUMNS}


def _report_values(u: User, lk: Lookups, managers: dict, profile: EmployeeProfile | None,
                   extra: dict | None = None) -> dict[str, object]:
    from app.core.crypto import decrypt_secret, mask_tail

    values = _row_values(u, lk, managers, profile, extra)
    if profile is None:
        return values
    for key, column, name in (("pan", "pan_enc", "PAN"), ("aadhaar", "aadhaar_enc", "Aadhaar"),
                              ("bank_account", "bank_account_enc", "bank account")):
        token = getattr(profile, column, None)
        if token:
            values[key] = mask_tail(decrypt_secret(token, label=name), mask="X")
    return values


def report(people: list[User], lk: Lookups, managers: dict, profiles: dict,
           keys: list[str], fmt: str = "xlsx", extras: dict | None = None) -> bytes:
    """Only the chosen columns, in the chosen order, one row per employee."""
    header = {k: h for k, h, _ in REPORT_COLUMNS}
    keys = [k for k in keys if k in REPORT_KEYS]
    extras = extras or {}
    rows = [_report_values(u, lk, managers, profiles.get(u.id), extras.get(u.id)) for u in people]
    if fmt == "csv":
        out = io.StringIO()
        writer = csv.writer(out)
        writer.writerow([header[k] for k in keys])
        for values in rows:
            writer.writerow(["" if values.get(k) in (None, "") else
                             (values[k].strftime("%d-%m-%Y") if isinstance(values[k], (date, datetime)) else values[k])
                             for k in keys])
        return ("﻿" + out.getvalue()).encode("utf-8")
    wb = Workbook()
    ws = wb.active
    ws.title = "Employee report"
    bold = Font(bold=True, color="FFFFFF")
    fill = PatternFill("solid", fgColor="0F3D66")
    for i, k in enumerate(keys, start=1):
        cell = ws.cell(row=1, column=i, value=header[k])
        cell.font, cell.fill = bold, fill
        cell.alignment = Alignment(vertical="center")
        ws.column_dimensions[get_column_letter(i)].width = max(14, min(40, len(header[k]) + 6))
    for r, values in enumerate(rows, start=2):
        for i, k in enumerate(keys, start=1):
            value = values.get(k)
            cell = ws.cell(row=r, column=i, value=value if value not in ("", None) else None)
            if isinstance(value, (date, datetime)):
                cell.number_format = "DD-MM-YYYY"
            elif k in _TEXT_KEYS or k in {"pan", "aadhaar", "bank_account"}:
                cell.number_format = "@"
    ws.freeze_panes = "A2"
    if keys:
        ws.auto_filter.ref = f"A1:{get_column_letter(len(keys))}{max(1, len(rows) + 1)}"
    return _to_bytes(wb)
