"""Employees to and from Excel: the sample file, the check, the import, the export."""

from __future__ import annotations

import io
import json
from datetime import date

from openpyxl import Workbook, load_workbook

from app.services.employee_io import COLUMNS, EXAMPLE_EMAIL

from tests.test_employee_hire import _grant_seats

HEADERS = [f"{c.header} *" if c.required else c.header for c in COLUMNS]
KEYS = [c.key for c in COLUMNS]


def _xlsx(rows: list[dict]) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Employees"
    ws.append(HEADERS)
    for row in rows:
        ws.append([row.get(k) for k in KEYS])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def _post(client, tenant, content: bytes, commit: bool, name: str = "people.xlsx"):
    return client.post(
        f"/api/v1/admin/employees/import?commit={'true' if commit else 'false'}",
        headers=tenant.headers(),
        files={"file": (name, content, "application/octet-stream")},
    )


def test_the_sample_file_has_every_column_and_the_example_row(client, tenants):
    acme, _ = tenants
    client.post("/api/v1/org/departments", json={"name": "Sales"}, headers=acme.headers())
    response = client.get("/api/v1/admin/employees/template.xlsx", headers=acme.headers())
    assert response.status_code == 200
    wb = load_workbook(io.BytesIO(response.content))
    assert {"Employees", "Instructions"} <= set(wb.sheetnames)
    ws = wb["Employees"]
    assert [c.value for c in ws[2]] == HEADERS
    assert ws.cell(row=3, column=KEYS.index("email") + 1).value == EXAMPLE_EMAIL
    # Every section of Add employee is in the file.
    assert {"pan", "bank_ifsc", "date_of_birth", "employment_type", "shift"} <= set(KEYS)


def test_the_columns_are_the_add_employee_forms_fields():
    """Exactly the form's fields: nothing it lacks, nothing it has left out."""
    assert {"timezone", "team"}.isdisjoint(KEYS)          # no input for them on the form
    assert {"employee_category", "disability_status", "schedule", "attendance_methods",
            "allowed_ips", "lwf_applicable", "gross_monthly", "salary_from",
            "permanent_same", "attendance_type"} <= set(KEYS)
    assert "bank_account_confirm" not in KEYS
    # The form's labels, in the form's order.
    headers = [c.header for c in COLUMNS]
    assert headers[:5] == ["First name", "Middle name", "Last name", "Work email", "Mobile number"]
    assert headers.index("Employee category") < headers.index("Employee ID") < headers.index("Date of joining")
    assert KEYS.index("permanent_same") < KEYS.index("permanent_address")
    assert KEYS[-1] == "role"
    # Fixed, and the form's own starting Mandatory.
    assert {c.key for c in COLUMNS if c.required} == {"first_name", "email", "joined_on", "role"}


def _form_settings(client, tenant, modes: dict) -> None:
    response = client.put("/api/v1/org/form-settings/employee-form",
                          json={"modes": modes, "order": []}, headers=tenant.headers())
    assert response.status_code == 200, response.text


def test_the_sample_and_export_follow_the_forms_settings(client, tenants):
    acme, _ = tenants
    _form_settings(client, acme, {"blood_group": "hide", "pan": "hide", "phone": "mandatory",
                                  "joined_on": "show", "first_name": "hide", "salary_from": "mandatory"})
    sample = load_workbook(io.BytesIO(
        client.get("/api/v1/admin/employees/template.xlsx", headers=acme.headers()).content))["Employees"]
    heads = [c.value for c in sample[2]]
    assert "Blood group" not in heads and "PAN" not in heads
    assert "Mobile number *" in heads and "Date of joining" in heads
    assert "First name *" in heads                      # fixed: never hidden
    assert "Salary effective from" in heads             # optional only: never mandatory
    exported = load_workbook(io.BytesIO(
        client.get("/api/v1/admin/employees/export.xlsx", headers=acme.headers()).content))["Employees"]
    assert [c.value for c in exported[2]] == heads
    columns = [c["key"] for c in client.get("/api/v1/admin/employees/report/columns",
                                            headers=acme.headers()).json()]
    assert "blood_group" not in columns and "pan" not in columns and "team" not in columns
    assert "uan" in columns and "full_name" in columns


def test_import_follows_the_forms_settings(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    _form_settings(client, acme, {"phone": "mandatory", "blood_group": "hide"})
    content = _xlsx([
        {"first_name": "Nophone", "email": "nophone@acmecorp.com"},
        {"first_name": "Hasphone", "email": "hasphone@acmecorp.com", "phone": "9800000001",
         "blood_group": "O+"},
    ])
    rows = _post(client, acme, content, commit=True).json()["rows"]
    assert rows[0]["state"] == "error" and "Mobile number is required." in rows[0]["messages"]
    assert rows[1]["state"] == "created", rows[1]
    people = {u["email"]: u for u in client.get("/api/v1/admin/employees", headers=acme.headers()).json()}
    profile = client.get(f"/api/v1/people/{people['hasphone@acmecorp.com']['id']}", headers=acme.headers()).json()
    assert profile.get("blood_group") in (None, "")     # a hidden field's column is ignored


def test_a_file_with_old_and_unknown_columns_still_imports(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    wb = Workbook()
    wb.active.append(["First name", "Work email", "Time zone", "Team", "Mobile", "Manager email"])
    wb.active.append(["Old", "old.file@acmecorp.com", "Asia/Kolkata", "Nope", "9811111111", None])
    out = io.BytesIO()
    wb.save(out)
    body = _post(client, acme, out.getvalue(), commit=True).json()
    assert body["created"] == 1, body
    people = {u["email"]: u for u in client.get("/api/v1/admin/employees", headers=acme.headers()).json()}
    assert people["old.file@acmecorp.com"]["phone"] == "9811111111"


def test_the_forms_other_fields_are_saved_like_the_form_saves_them(client, tenants):
    from app.db.session import SessionLocal
    from app.models import WorkSchedule
    from app.models.hrsettings import EmployeeCategory

    acme, _ = tenants
    _grant_seats(acme.id)
    with SessionLocal() as db:
        db.add(EmployeeCategory(org_id=acme.id, name="Intern", prefix="INT"))
        db.add(WorkSchedule(org_id=acme.id, name="Late", start_time="11:00", end_time="20:00"))
        db.commit()
    for body in (
        {"code": "BASIC", "name": "Basic", "calculation": "percent_of_gross", "rate_bps": 5000,
         "is_basic": True, "sort_order": 10},
        {"code": "SPL", "name": "Special Allowance", "calculation": "balance", "rate_bps": 0,
         "is_basic": False, "is_pf_wage": False, "sort_order": 90},
    ):
        assert client.post("/api/v1/payroll/components", json=body, headers=acme.headers()).status_code == 201
    content = _xlsx([{
        "first_name": "Kiran", "email": "kiran@acmecorp.com", "joined_on": date(2026, 5, 1),
        "employee_category": "intern", "disability_status": "Yes", "disability_type": "Hearing",
        "schedule": "Late", "attendance_methods": "Manual Attendance, Biometric",
        "allowed_ips": "103.65.21.197", "lwf_applicable": "Yes", "gross_monthly": 50000,
    }])
    body = _post(client, acme, content, commit=True).json()
    assert body["created"] == 1, body
    assert body["rows"][0]["messages"] == []
    people = {u["email"]: u for u in client.get("/api/v1/admin/employees", headers=acme.headers()).json()}
    kiran = people["kiran@acmecorp.com"]
    assert kiran["employee_code"].startswith("INT")
    with SessionLocal() as db:
        from app.models import User
        user = db.get(User, __import__("uuid").UUID(kiran["id"]))
        assert db.get(WorkSchedule, user.schedule_id).name == "Late"
    profile = client.get(f"/api/v1/people/{kiran['id']}", headers=acme.headers()).json()
    assert profile["disability_status"] == "yes" and profile["disability_type"] == "Hearing"
    assert profile["lwf_applicable"] is True
    assert profile["attendance_methods"] == "manual,biometric"
    assert profile["allowed_ips"] == "103.65.21.197"
    salary = client.get(f"/api/v1/payroll/{kiran['id']}", headers=acme.headers()).json()
    assert salary[0]["gross_monthly"] == 5000000 and salary[0]["effective_from"] == "2026-05-01"

    # And the export shows them back the way the form does.
    exported = load_workbook(io.BytesIO(
        client.get("/api/v1/admin/employees/export.xlsx", headers=acme.headers()).content))["Employees"]
    row = next(r for r in exported.iter_rows(min_row=3, values_only=True) if "kiran@acmecorp.com" in r)
    got = dict(zip(KEYS, row))
    assert got["employee_category"] == "Intern" and got["schedule"] == "Late"
    assert got["disability_status"] == "Yes" and got["lwf_applicable"] == "Yes"
    assert got["attendance_methods"] == "Manual Attendance, Biometric Attendance"
    assert got["gross_monthly"] == 50000


def test_the_export_leaves_the_secrets_blank(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    content = _xlsx([{"first_name": "Sec", "email": "sec@acmecorp.com", "pan": "ABCDE1234F",
                      "aadhaar": "123456789012", "bank_account": "50100012345678", "uan": "100200300400"}])
    assert _post(client, acme, content, commit=True).json()["created"] == 1
    exported = load_workbook(io.BytesIO(
        client.get("/api/v1/admin/employees/export.xlsx", headers=acme.headers()).content))["Employees"]
    row = dict(zip(KEYS, next(r for r in exported.iter_rows(min_row=3, values_only=True) if "sec@acmecorp.com" in r)))
    assert row["pan"] is None and row["aadhaar"] is None and row["bank_account"] is None
    assert row["uan"] == "100200300400"


def test_the_sample_file_imports_untouched_with_its_example_skipped(client, tenants):
    acme, _ = tenants
    sample = client.get("/api/v1/admin/employees/template.xlsx", headers=acme.headers()).content
    body = _post(client, acme, sample, commit=False).json()
    assert body["skipped"] == 1 and body["ready"] == 0 and body["errors"] == 0


def test_check_writes_nothing_and_commit_creates_the_ready_rows(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    client.post("/api/v1/org/departments", json={"name": "Sales"}, headers=acme.headers())
    content = _xlsx([
        {"first_name": "Asha", "last_name": "Rao", "email": "asha@acmecorp.com", "department": "sales",
         "joined_on": date(2026, 4, 1), "status": "Pre-joining", "phone": 9876543210},
        {"first_name": "Bad", "email": "not-an-email"},
        {"first_name": "Ravi", "email": "ravi@acmecorp.com", "department": "Marketing"},
    ])

    preview = _post(client, acme, content, commit=False).json()
    assert [r["state"] for r in preview["rows"]] == ["ready", "error", "error"]
    assert "not a valid email" in preview["rows"][1]["messages"][0]
    assert "Marketing" in preview["rows"][2]["messages"][0]
    emails = [u["email"] for u in client.get("/api/v1/admin/employees", headers=acme.headers()).json()]
    assert "asha@acmecorp.com" not in emails

    done = _post(client, acme, content, commit=True).json()
    assert done["created"] == 1
    people = {u["email"]: u for u in client.get("/api/v1/admin/employees", headers=acme.headers()).json()}
    asha = people["asha@acmecorp.com"]
    assert asha["full_name"] == "Asha Rao"
    assert asha["department_name"] == "Sales"
    assert asha["joined_on"] == "2026-04-01"
    assert asha["status"] == "pending_setup"
    assert asha["phone"] == "9876543210"
    assert asha["employee_code"]  # minted from the series
    assert "ravi@acmecorp.com" not in people


def test_a_manager_can_be_someone_else_in_the_same_file(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    content = _xlsx([
        {"first_name": "Report", "email": "report@acmecorp.com", "manager_email": "boss@acmecorp.com"},
        {"first_name": "Boss", "email": "boss@acmecorp.com"},
    ])
    assert _post(client, acme, content, commit=True).json()["created"] == 2
    people = {u["email"]: u for u in client.get("/api/v1/admin/employees", headers=acme.headers()).json()}
    assert people["report@acmecorp.com"]["manager_id"] == people["boss@acmecorp.com"]["id"]


def test_duplicates_are_caught_in_the_file_and_against_the_company(client, tenants):
    acme, _ = tenants
    content = _xlsx([
        {"first_name": "Dup", "email": "dup@acmecorp.com"},
        {"first_name": "Dup again", "email": "dup@acmecorp.com"},
        {"first_name": "Owner twin", "email": acme.owner.email},
    ])
    rows = _post(client, acme, content, commit=False).json()["rows"]
    assert rows[0]["state"] == "ready"
    assert "row 2" in rows[1]["messages"][0]
    assert rows[2]["state"] == "skipped"
    assert any("Already an employee" in m for m in rows[2]["messages"])


def test_a_file_without_the_headers_is_refused_whole(client, tenants):
    acme, _ = tenants
    wb = Workbook()
    wb.active.append(["Name", "Phone"])
    out = io.BytesIO()
    wb.save(out)
    response = _post(client, acme, out.getvalue(), commit=False)
    assert response.status_code == 422
    assert "headers" in response.json()["detail"]


def test_csv_with_the_same_columns_is_accepted(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    text = ",".join(HEADERS) + "\nMeena,,Iyer,meena@acmecorp.com" + "," * (len(HEADERS) - 4) + "\n"
    body = _post(client, acme, text.encode(), commit=True, name="people.csv").json()
    assert body["created"] == 1


def test_export_reimports_as_duplicates_not_as_garbage(client, tenants):
    acme, _ = tenants
    exported = client.get("/api/v1/admin/employees/export.xlsx", headers=acme.headers())
    assert exported.status_code == 200
    rows = _post(client, acme, exported.content, commit=False).json()["rows"]
    assert rows and all(r["state"] == "skipped" and any("Already an employee" in m for m in r["messages"])
                        for r in rows)


def test_only_administrators_can_import(client, tenants):
    acme, _ = tenants
    response = client.post(
        "/api/v1/admin/employees/import",
        headers=acme.headers(acme.employee_token),
        files={"file": ("p.xlsx", _xlsx([]), "application/octet-stream")},
    )
    assert response.status_code == 403


def test_without_seats_each_row_says_why_it_was_not_created(client, tenants):
    acme, _ = tenants
    content = _xlsx([{"first_name": "Noseat", "email": "noseat@acmecorp.com"}])
    body = _post(client, acme, content, commit=True).json()
    assert body["created"] == 0
    assert body["rows"][0]["state"] == "error"
    assert "subscription" in body["rows"][0]["messages"][0].lower()


def test_the_full_record_is_saved_not_only_the_account(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    content = _xlsx([{
        "first_name": "Neha", "last_name": "Kulkarni", "email": "neha.k@acmecorp.com",
        "joined_on": date(2026, 4, 1),
        "date_of_birth": "15-06-1995", "gender": "Female", "marital_status": "Married",
        "blood_group": "O+", "nationality": "Indian", "father_name": "Ravi Kulkarni",
        "personal_email": "neha.personal@gmail.com", "emergency_name": "Ravi Kulkarni",
        "emergency_relationship": "Father", "emergency_phone": "9800011111",
        "current_address": "12 MG Road", "current_city": "Pune", "current_state": "Maharashtra",
        "current_postal_code": "411001", "permanent_same": "Yes",
        "pan": "abcde1234f", "aadhaar": "1234 5678 9012", "uan": "100200300400",
        "bank_name": "HDFC Bank", "bank_ifsc": "HDFC0001234", "bank_account": "50100012345678",
        "employment_type": "Full-time", "work_location": "Pune", "grade": "L2",
        "probation_months": 6, "notice_period_days": 30, "bgv_status": "Pending",
        "attendance_type": "Hybrid",
    }])
    body = _post(client, acme, content, commit=True).json()
    assert body["created"] == 1, body
    assert body["rows"][0]["messages"] == []
    people = {u["email"]: u for u in client.get("/api/v1/admin/employees", headers=acme.headers()).json()}
    profile = client.get(f"/api/v1/people/{people['neha.k@acmecorp.com']['id']}", headers=acme.headers()).json()
    assert profile["date_of_birth"] == "1995-06-15"
    assert profile["gender"] == "female"
    assert profile["blood_group"] == "O+"
    assert profile["permanent_city"] == "Pune"          # "same as current" copied
    assert profile["current_country"] == "IN"           # defaulted
    assert profile["has_pan"] and profile["pan_masked"].endswith("234F")
    assert profile["has_bank_account"]
    assert profile["bank_account_name"] == "Neha Kulkarni"  # defaulted to the employee
    assert profile["employment_type"] == "full_time"
    assert profile["attendance_type"] == "hybrid"
    assert profile["notice_period_days"] == 30
    assert profile["probation_end_on"] == "2026-10-01"


def test_probation_status_is_saved_from_the_file(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    content = _xlsx([
        {"first_name": "Kabir", "email": "kabir@acmecorp.com", "joined_on": date(2026, 4, 1),
         "probation_status": "Consultant"},
        {"first_name": "Isha", "email": "isha@acmecorp.com", "joined_on": date(2026, 4, 1),
         "probation_status": "confirmed"},
        {"first_name": "Dev", "email": "dev@acmecorp.com", "joined_on": date(2026, 4, 1),
         "probation_months": 3},
        {"first_name": "Bad", "email": "bad.ps@acmecorp.com", "probation_status": "abc"},
    ])
    body = _post(client, acme, content, commit=True).json()
    assert body["created"] == 3, body
    bad = next(r for r in body["rows"] if r["email"] == "bad.ps@acmecorp.com")
    assert "Probation status" in " ".join(bad["messages"])
    people = {u["email"]: u for u in client.get("/api/v1/admin/employees", headers=acme.headers()).json()}

    def profile(email):
        return client.get(f"/api/v1/people/{people[email]['id']}", headers=acme.headers()).json()

    assert profile("kabir@acmecorp.com")["confirmation_status"] == "consultant"
    isha = profile("isha@acmecorp.com")
    assert isha["confirmation_status"] == "confirmed" and isha["confirmed_on"] == "2026-04-01"
    assert profile("dev@acmecorp.com")["confirmation_status"] == "probation"  # from the months, as before


def test_hr_fields_are_validated_at_the_check(client, tenants):
    acme, _ = tenants
    content = _xlsx([{
        "first_name": "Bad", "email": "bad.hr@acmecorp.com",
        "pan": "12345", "bank_ifsc": "nope", "gender": "Robot", "probation_months": 99,
    }])
    row = _post(client, acme, content, commit=False).json()["rows"][0]
    assert row["state"] == "error"
    text = " ".join(row["messages"])
    assert "Gender" in text and "PAN" in text and "IFSC" in text and "Probation" in text


# ------------------------------------------------------------ match columns --


def _own_layout() -> bytes:
    """A company's own sheet: a title row, its own headers, City in the fifth column, one name column."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Staff"
    ws.append(["LRS staff list"])
    ws.append(["Emp Name", "Mail ID", "Contact No", "Pradesh", "Town", "Remarks"])
    ws.append(["Rohit Kumar Verma", "rohit.v@acmecorp.com", 9811122233, "Madhya Pradesh", "Indore", "new"])
    ws.append(["Sana Ali", "sana.ali@acmecorp.com", "9811122234", "Gujarat", "Surat", ""])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def _inspect(client, tenant, content: bytes, name: str = "staff.xlsx"):
    return client.post("/api/v1/admin/employees/import/columns", headers=tenant.headers(),
                       files={"file": (name, content, "application/octet-stream")})


def test_match_columns_reads_any_layout_and_suggests_from_the_headers(client, tenants):
    acme, _ = tenants
    body = _inspect(client, acme, _own_layout()).json()
    assert body["header_row"] == 1          # the title row above is not the header
    assert body["rows"] == 2
    by_header = {c["header"]: c for c in body["columns"]}
    assert by_header["Town"]["index"] == 4 and by_header["Town"]["samples"] == ["Indore", "Surat"]
    s = body["suggested"]
    assert (s["full_name"], s["email"], s["phone"], s["current_city"]) == (0, 1, 2, 4)
    assert "Remarks" not in {next(c["header"] for c in body["columns"] if c["index"] == i) for i in s.values()}
    keys = [f["key"] for f in body["fields"]]
    assert keys.index("full_name") == keys.index("first_name") - 1
    required = {f["key"] for f in body["fields"] if f["required"]}
    assert {"first_name", "email"} <= required
    assert {"joined_on", "role"}.isdisjoint(required)   # the form fills these in when left out


def test_match_columns_suggests_everything_on_the_sample_file(client, tenants):
    acme, _ = tenants
    sample = client.get("/api/v1/admin/employees/template.xlsx", headers=acme.headers()).content
    body = _inspect(client, acme, sample).json()
    assert body["header_row"] == 1
    assert set(body["suggested"]) == set(KEYS)
    assert "full_name" not in body["suggested"]
    # The example row is not shown as a sample.
    email = next(c for c in body["columns"] if c["index"] == body["suggested"]["email"])
    assert EXAMPLE_EMAIL not in email["samples"]


def test_a_matched_file_imports_where_the_person_said_the_columns_are(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    mapping = {"full_name": 0, "email": 1, "phone": 2, "current_state": 3, "current_city": 4}
    body = client.post(
        "/api/v1/admin/employees/import?commit=true", headers=acme.headers(),
        files={"file": ("staff.xlsx", _own_layout(), "application/octet-stream")},
        data={"mapping": json.dumps(mapping), "header_row": "1"},
    ).json()
    assert body["created"] == 2, body
    assert [r["row"] for r in body["rows"]] == [3, 4]
    assert body["rows"][0]["phone"] == "9811122233"          # the review table's details
    people = {u["email"]: u for u in client.get("/api/v1/admin/employees", headers=acme.headers()).json()}
    rohit = client.get(f"/api/v1/people/{people['rohit.v@acmecorp.com']['id']}", headers=acme.headers()).json()
    assert (rohit["current_city"], rohit["current_state"]) == ("Indore", "Madhya Pradesh")
    assert people["rohit.v@acmecorp.com"]["full_name"] == "Rohit Kumar Verma"
    assert people["rohit.v@acmecorp.com"]["phone"] == "9811122233"


def test_a_match_without_email_or_name_is_refused(client, tenants):
    acme, _ = tenants
    for mapping in ({"full_name": 0}, {"email": 1}, "not json"):
        response = client.post(
            "/api/v1/admin/employees/import", headers=acme.headers(),
            files={"file": ("staff.xlsx", _own_layout(), "application/octet-stream")},
            data={"mapping": mapping if isinstance(mapping, str) else json.dumps(mapping)},
        )
        assert response.status_code == 422, mapping


def test_form_settings_keep_a_field_moved_to_another_part(client, tenants):
    acme, _ = tenants
    url = "/api/v1/org/form-settings/employee-form"
    body = {"modes": {}, "order": [], "sections": {"employment_type": "basic-joining", "bad": 5}}
    response = client.put(url, json=body, headers=acme.headers())
    assert response.status_code == 200, response.text
    assert response.json()["sections"] == {"employment_type": "basic-joining"}
    assert client.get(url, headers=acme.headers()).json()["sections"] == {"employment_type": "basic-joining"}
    # Without moves the setting stays as it was before: modes and order only.
    response = client.put(url, json={"modes": {}, "order": []}, headers=acme.headers())
    assert "sections" not in response.json()


def test_project_po_and_so_import_and_export(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    client.post("/api/v1/projects", json={"name": "ABC Bank", "code": "ABC"}, headers=acme.headers())
    content = _xlsx([
        {"first_name": "Onproject", "email": "onproject@acmecorp.com", "project": "abc",
         "po_number": "PO/2026/0045", "so_number": "SO/2026/0112"},
        {"first_name": "Badproject", "email": "badproject@acmecorp.com", "project": "Nowhere"},
    ])
    rows = _post(client, acme, content, commit=True).json()["rows"]
    assert rows[0]["state"] == "created", rows[0]
    assert rows[1]["state"] == "error" and any("Nowhere" in m for m in rows[1]["messages"])
    people = {u["email"]: u for u in client.get("/api/v1/admin/employees", headers=acme.headers()).json()}
    person = people["onproject@acmecorp.com"]
    assert person["project_name"] == "ABC Bank"
    profile = client.get(f"/api/v1/people/{person['id']}", headers=acme.headers()).json()
    assert (profile["po_number"], profile["so_number"]) == ("PO/2026/0045", "SO/2026/0112")
    sheet = load_workbook(io.BytesIO(
        client.get("/api/v1/admin/employees/export.xlsx", headers=acme.headers()).content))["Employees"]
    heads = [c.value for c in sheet[2]]
    row = next(r for r in sheet.iter_rows(min_row=3, values_only=True) if "onproject@acmecorp.com" in r)
    assert (row[heads.index("Project")], row[heads.index("PO Number")], row[heads.index("SO Number")]) == \
        ("ABC Bank", "PO/2026/0045", "SO/2026/0112")


# ------------------------------------------------ reporting manager matching --


def _people(client, tenant) -> dict:
    return {u["email"]: u for u in client.get("/api/v1/admin/employees", headers=tenant.headers()).json()}


def test_the_manager_can_be_named_by_employee_id_email_or_name(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    content = _xlsx([
        {"first_name": "Rahul", "last_name": "Boss", "email": "rahul@acmecorp.com", "employee_code": "LRS 011"},
        {"first_name": "By", "last_name": "Code", "email": "bycode@acmecorp.com", "manager_email": "lrs011"},
        {"first_name": "By", "last_name": "Zeros", "email": "byzeros@acmecorp.com", "manager_email": "LRS 11"},
        {"first_name": "By", "last_name": "Name", "email": "byname@acmecorp.com", "manager_email": "rahul  BOSS"},
        {"first_name": "By", "last_name": "Mail", "email": "bymail@acmecorp.com", "manager_email": "RAHUL@acmecorp.com"},
        {"first_name": "Lost", "email": "lost@acmecorp.com", "manager_email": "LRS 999"},
    ])
    check = _post(client, acme, content, commit=False).json()
    rows = {r["email"]: r for r in check["rows"]}
    assert rows["bycode@acmecorp.com"]["manager_via"] == "Employee ID"
    assert rows["byname@acmecorp.com"]["manager_via"] == "name"
    assert rows["bymail@acmecorp.com"]["manager_via"] == "work email"
    assert rows["bycode@acmecorp.com"]["manager"] == "Rahul Boss"
    assert rows["lost@acmecorp.com"]["state"] == "error"
    assert "LRS 999" in rows["lost@acmecorp.com"]["messages"][0]

    assert _post(client, acme, content, commit=True).json()["created"] == 5
    people = _people(client, acme)
    boss = people["rahul@acmecorp.com"]["id"]
    for email in ("bycode", "byzeros", "byname", "bymail"):
        assert people[f"{email}@acmecorp.com"]["manager_id"] == boss


def test_two_people_with_the_same_name_are_not_guessed_between(client, tenants):
    acme, _ = tenants
    content = _xlsx([
        {"first_name": "Amit", "last_name": "Kumar", "email": "amit1@acmecorp.com"},
        {"first_name": "Amit", "last_name": "Kumar", "email": "amit2@acmecorp.com"},
        {"first_name": "Report", "email": "report@acmecorp.com", "manager_email": "Amit Kumar"},
    ])
    rows = {r["email"]: r for r in _post(client, acme, content, commit=False).json()["rows"]}
    assert rows["report@acmecorp.com"]["state"] == "error"
    assert "2 people have this name" in rows["report@acmecorp.com"]["messages"][0]


def test_the_setting_limits_how_the_manager_is_read(client, tenants):
    acme, _ = tenants
    assert client.get("/api/v1/admin/employees/import/settings",
                      headers=acme.headers()).json() == {"manager_match": "auto"}
    response = client.put("/api/v1/admin/employees/import/settings", json={"manager_match": "code"},
                          headers=acme.headers())
    assert response.status_code == 200 and response.json() == {"manager_match": "code"}
    content = _xlsx([
        {"first_name": "Rahul", "last_name": "Boss", "email": "rahul@acmecorp.com", "employee_code": "LRS 011"},
        {"first_name": "By", "last_name": "Name", "email": "byname@acmecorp.com", "manager_email": "Rahul Boss"},
        {"first_name": "By", "last_name": "Code", "email": "bycode@acmecorp.com", "manager_email": "LRS 011"},
    ])
    rows = {r["email"]: r for r in _post(client, acme, content, commit=False).json()["rows"]}
    assert rows["byname@acmecorp.com"]["state"] == "error"
    assert rows["bycode@acmecorp.com"]["state"] == "ready"
    assert client.put("/api/v1/admin/employees/import/settings", json={"manager_match": "anything"},
                      headers=acme.headers()).status_code == 422


def test_existing_employees_get_only_their_manager_from_the_file(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    first = _xlsx([
        {"first_name": "Boss", "email": "boss@acmecorp.com", "employee_code": "LRS 001"},
        {"first_name": "Worker", "email": "worker@acmecorp.com", "employee_code": "LRS 002", "phone": "9876543210"},
    ])
    assert _post(client, acme, first, commit=True).json()["created"] == 2
    # The same people again, now with a manager and a different mobile number.
    again = _xlsx([
        {"first_name": "Boss", "email": "boss@acmecorp.com", "employee_code": "LRS 001"},
        {"first_name": "Worker", "email": "worker@acmecorp.com", "employee_code": "LRS 002",
         "phone": "9000000000", "manager_email": "LRS 001"},
    ])
    check = _post(client, acme, again, commit=False).json()
    rows = {r["email"]: r for r in check["rows"]}
    assert rows["boss@acmecorp.com"]["state"] == "skipped"
    assert rows["worker@acmecorp.com"]["state"] == "update"
    assert check["update"] == 1
    done = _post(client, acme, again, commit=True).json()
    assert done["updated"] == 1 and done["created"] == 0
    people = _people(client, acme)
    assert people["worker@acmecorp.com"]["manager_id"] == people["boss@acmecorp.com"]["id"]
    assert people["worker@acmecorp.com"]["phone"] == "9876543210"  # nothing else changed
    # Running it once more changes nothing.
    rows = {r["email"]: r for r in _post(client, acme, again, commit=False).json()["rows"]}
    assert rows["worker@acmecorp.com"]["state"] == "skipped"


def test_a_reporting_loop_from_the_file_is_refused(client, tenants):
    acme, _ = tenants
    _grant_seats(acme.id)
    content = _xlsx([
        {"first_name": "Alpha", "email": "alpha@acmecorp.com", "employee_code": "A1"},
        {"first_name": "Beta", "email": "beta@acmecorp.com", "employee_code": "B1", "manager_email": "A1"},
    ])
    assert _post(client, acme, content, commit=True).json()["created"] == 2
    loop = _xlsx([{"first_name": "Alpha", "email": "alpha@acmecorp.com", "manager_email": "B1"}])
    done = _post(client, acme, loop, commit=True).json()
    assert done["updated"] == 0
    assert done["rows"][0]["state"] == "error"
    assert "loop" in done["rows"][0]["messages"][0]
    assert _people(client, acme)["alpha@acmecorp.com"]["manager_id"] is None

def test_a_zero_or_na_in_the_manager_column_means_no_manager(client, tenants):
    acme, _ = tenants
    content = _xlsx([
        {"first_name": "Top", "email": "top@acmecorp.com", "manager_email": 0},
        {"first_name": "Next", "email": "next@acmecorp.com", "manager_email": "N/A"},
        {"first_name": "Dash", "email": "dash@acmecorp.com", "manager_email": "-"},
    ])
    rows = _post(client, acme, content, commit=False).json()["rows"]
    assert [r["state"] for r in rows] == ["ready", "ready", "ready"]
    assert all(r["manager"] == "" for r in rows)

def test_a_manager_on_a_row_that_needs_fixing_is_named_as_the_reason(client, tenants):
    acme, _ = tenants
    content = _xlsx([
        {"first_name": "Director", "employee_code": "LRS 062"},                       # no email
        {"first_name": "Report", "email": "report@acmecorp.com", "manager_email": "LRS 062"},
        {"first_name": "Bad", "email": "not-an-email", "employee_code": "LRS 070"},
        {"first_name": "Under bad", "email": "under@acmecorp.com", "manager_email": "LRS 070"},
    ])
    rows = {r["row"]: r for r in _post(client, acme, content, commit=False).json()["rows"]}
    report, under = rows[3], rows[5]
    assert report["state"] == "error"
    assert "is on row 2 of this file" in report["messages"][0] and "Work email" in report["messages"][0]
    assert under["state"] == "ready" and under["manager"] == ""
    assert "row 4" in under["messages"][0]
