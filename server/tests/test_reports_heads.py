"""Reports by head: each Reports page lists only its head's reports, a head is refused to who may not open it,
and any report downloads as an Excel sheet."""

from __future__ import annotations

import io

from tests.test_erp import acme  # noqa: F401

API = "/api/v1/reports"


def test_each_head_lists_only_its_own_reports(client, acme):
    everything = client.get(f"{API}/catalogue", headers=acme.headers()).json()
    heads = {e["head"] for e in everything}
    assert {"hr", "crm", "erp", "dispatch", "assets", "desk"} <= heads
    crm = client.get(f"{API}/catalogue?head=crm", headers=acme.headers()).json()
    assert crm and {e["head"] for e in crm} == {"crm"}
    desk = client.get(f"{API}/catalogue?head=desk", headers=acme.headers()).json()
    assert "time" in {e["key"] for e in desk}
    assert client.get(f"{API}/catalogue?head=nope", headers=acme.headers()).status_code == 404


def test_an_employee_cannot_open_admin_heads(client, acme):
    staff = acme.headers(acme.employee_token)
    heads = {e["head"] for e in client.get(f"{API}/catalogue", headers=staff).json()}
    assert not heads & {"payroll", "dispatch", "assets", "hr", "erp"}
    assert client.get(f"{API}/asset_register", headers=staff).status_code == 403
    assert client.get(f"{API}/asset_register", headers=acme.headers()).status_code == 200


def test_a_report_downloads_as_excel(client, acme):
    from openpyxl import load_workbook

    assert client.get(f"{API}/late_early/export.xlsx", headers=acme.headers()).status_code == 200
    r = client.get(f"{API}/asset_register/export.xlsx", headers=acme.headers())
    assert r.status_code == 200 and "spreadsheetml" in r.headers["content-type"]
    ws = load_workbook(io.BytesIO(r.content)).active
    assert ws.cell(1, 1).value == "Asset tag" or ws.cell(1, 1).value
