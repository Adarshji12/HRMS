"""Employees → Send login invite: a welcome mail with a single-use link to choose a password.

1. Only an administrator lists or sends.
2. The list says who has no password yet.
3. The link sets a password once; the employee then signs in with it.
4. Somebody from another company is never invited.
5. Where mail is set up, a refused delivery is reported on the row.
"""

from __future__ import annotations

from urllib.parse import parse_qs, urlparse

import pytest

from app.core import ratelimit
from app.db.session import SessionLocal
from app.models import User


@pytest.fixture(autouse=True)
def _fresh_limits():
    """Setting a password is rate-limited per address; these tests must not use up others' budget."""
    ratelimit.limiter._hits.clear()
    yield
    ratelimit.limiter._hits.clear()


def _clear_password(user_id) -> None:
    with SessionLocal() as db:
        db.get(User, user_id).password_hash = None
        db.commit()


def _token(url: str) -> str:
    return parse_qs(urlparse(url).query)["token"][0]


def test_only_an_administrator_can_list_or_send(client, tenants):
    acme, _ = tenants
    staff = acme.headers(acme.employee_token)
    assert client.get("/api/v1/admin/login-invites", headers=staff).status_code == 403
    assert client.post("/api/v1/admin/login-invites", json={"user_ids": [str(acme.employee.id)]},
                       headers=staff).status_code == 403


def test_the_list_marks_who_has_no_password(client, tenants):
    acme, _ = tenants
    _clear_password(acme.employee.id)
    body = client.get("/api/v1/admin/login-invites", headers=acme.headers()).json()
    rows = {r["email"]: r for r in body["people"]}
    assert rows[acme.employee.email]["has_password"] is False
    assert rows[acme.owner.email]["has_password"] is True
    assert body["mail_ready"] is False  # no SMTP in tests


def test_the_invite_link_sets_a_password_once_and_they_can_sign_in(client, tenants):
    acme, _ = tenants
    _clear_password(acme.employee.id)
    sent = client.post("/api/v1/admin/login-invites", json={"user_ids": [str(acme.employee.id)]},
                       headers=acme.headers())
    assert sent.status_code == 200, sent.text
    [row] = sent.json()
    assert row["sent"] is False and row["dev_link"]  # development: no mail, the link comes back
    token = _token(row["dev_link"])

    check = client.get("/api/v1/auth/reset-password", params={"token": token},
                       headers={"X-Org-Slug": acme.slug})
    assert check.status_code == 200 and check.json()["invite"] is True

    done = client.post("/api/v1/auth/reset-password", json={"token": token, "password": "my-new-pass-1"},
                       headers={"X-Org-Slug": acme.slug})
    assert done.status_code == 200, done.text
    login = client.post("/api/v1/auth/login", json={"email": acme.employee.email, "password": "my-new-pass-1"},
                        headers={"X-Org-Slug": acme.slug})
    assert login.status_code == 200
    again = client.post("/api/v1/auth/reset-password", json={"token": token, "password": "another-pass-2"},
                        headers={"X-Org-Slug": acme.slug})
    assert again.status_code == 400


def test_someone_from_another_company_is_never_invited(client, tenants):
    acme, globex = tenants
    sent = client.post("/api/v1/admin/login-invites", json={"user_ids": [str(globex.employee.id)]},
                       headers=acme.headers())
    assert sent.status_code == 200 and sent.json() == []


def test_with_mail_set_up_the_mail_goes_and_a_refusal_is_reported(client, tenants, monkeypatch):
    acme, _ = tenants
    from app.api.v1 import admin as admin_api
    from app.services import email as email_svc

    monkeypatch.setattr(admin_api, "_mail_ready", lambda org_id: True)
    mails: list[tuple[str, str]] = []

    def fake_send(to, name, org_name, url, days, org_id=None):
        mails.append((to, url))
        return to != acme.owner.email

    monkeypatch.setattr(email_svc, "send_login_invite", fake_send)
    monkeypatch.setattr(email_svc, "last_error", lambda: "SMTPRecipientsRefused")
    sent = client.post("/api/v1/admin/login-invites",
                       json={"user_ids": [str(acme.employee.id), str(acme.owner.id)]}, headers=acme.headers())
    assert sent.status_code == 200, sent.text
    rows = {r["email"]: r for r in sent.json()}
    assert rows[acme.employee.email]["sent"] is True and rows[acme.employee.email]["dev_link"] is None
    assert rows[acme.owner.email]["sent"] is False and rows[acme.owner.email]["error"] == "SMTPRecipientsRefused"
    assert len(mails) == 2 and "/reset-password?token=" in mails[0][1]
