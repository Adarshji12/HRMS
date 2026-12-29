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


def test_each_head_has_a_dashboard_built_from_its_reports(client, acme):
    for head in ("hr", "payroll", "crm", "erp", "dispatch", "assets", "desk"):
        r = client.get(f"{API}/dashboard?head={head}", headers=acme.headers())
        assert r.status_code == 200, (head, r.text)
        body = r.json()
        assert body["tiles"] and body["charts"], head
        keys = {e["key"] for e in client.get(f"{API}/catalogue?head={head}", headers=acme.headers()).json()}
        assert {t["report"] for t in body["tiles"]} | {c["report"] for c in body["charts"]} <= keys, head
        trend = next(c for c in body["charts"] if c["kind"] == "trend")
        assert len(trend["points"]) == 30  # the default 30 days, one slot a day
    assert client.get(f"{API}/dashboard?head=nope", headers=acme.headers()).status_code == 404


def test_a_dashboard_is_refused_like_its_head(client, acme):
    staff = acme.headers(acme.employee_token)
    assert client.get(f"{API}/dashboard?head=payroll", headers=staff).status_code == 403
    assert client.get(f"{API}/dashboard?head=crm", headers=staff).status_code == 200


def test_a_long_range_dashboard_groups_by_month(client, acme):
    r = client.get(f"{API}/dashboard?head=erp&start=2026-04-01&end=2026-12-29", headers=acme.headers()).json()
    trend = next(c for c in r["charts"] if c["kind"] == "trend")
    assert [p["label"] for p in trend["points"]][:2] == ["Apr", "May"] and len(trend["points"]) == 9
    assert r["prev_end"] == "2026-03-31"
