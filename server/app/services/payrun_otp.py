"""The OTP asked for before a pay run is deleted.

The code is mailed to the address set under Payroll settings. Until outgoing mail
(SMTP) is set up there is nothing to mail it with, so the code is the fixed
temporary one, ``TEMP_CODE``. As soon as SMTP is configured, every new code is a
random one sent by mail and the temporary code stops working.

A code is for one run and the person who asked for it, lapses after ten minutes
and is spent after five wrong tries. Only a hash of it is stored.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import PayRunDeleteOtp, User
from app.services import email as email_svc
from app.services import mailconfig
from app.services.hrsettings import get_settings

#: The code while outgoing mail is not set up. Temporary, by the company's choice.
TEMP_CODE = "1234"
TTL = timedelta(minutes=10)
MAX_ATTEMPTS = 5
RESEND_AFTER = timedelta(seconds=60)
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class OtpError(Exception):
    def __init__(self, code: str, message: str, status_code: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(at: datetime) -> datetime:
    # SQLite hands back naive datetimes; they were stored as UTC.
    return at if at.tzinfo else at.replace(tzinfo=timezone.utc)


def _hash(otp_id: uuid.UUID, code: str) -> str:
    return hmac.new(settings.secret_key.encode(), f"{otp_id}:{code}".encode(), hashlib.sha256).hexdigest()


def mask(address: str) -> str:
    """ad•••@gmail.com — enough to recognise, not enough to copy."""
    name, _, domain = address.partition("@")
    return f"{name[:2]}{'•' * max(3, len(name) - 2)}@{domain}"


def smtp_ready(org_id: uuid.UUID) -> bool:
    return mailconfig.resolve(org_id=org_id).configured


def get_config(db: Session, org_id: uuid.UUID) -> dict:
    return {"email": get_settings(db, org_id).payrun_delete_otp_email, "smtp_ready": smtp_ready(org_id)}


def save_email(db: Session, org_id: uuid.UUID, address: str | None) -> dict:
    value = (address or "").strip() or None
    if value is not None and not _EMAIL.match(value):
        raise OtpError("bad_email", "Enter a valid email address.")
    row = get_settings(db, org_id)
    row.payrun_delete_otp_email = value
    db.commit()
    return get_config(db, org_id)


def request(db: Session, viewer: User, run_id: uuid.UUID, run_label: str) -> dict:
    """Make a new code for this run and person, and mail it when mail is set up."""
    org_id = viewer.org_id
    last = db.scalar(select(PayRunDeleteOtp).where(
        PayRunDeleteOtp.run_id == run_id, PayRunDeleteOtp.requested_by == viewer.id,
    ).order_by(PayRunDeleteOtp.created_at.desc()))
    if last is not None and last.mode == "email" and _now() - _aware(last.created_at) < RESEND_AFTER:
        wait = int((RESEND_AFTER - (_now() - _aware(last.created_at))).total_seconds()) + 1
        raise OtpError("otp_wait", f"An OTP was just sent. Ask again in {wait} seconds.", 429)

    ready = smtp_ready(org_id)
    address = get_settings(db, org_id).payrun_delete_otp_email
    if ready and not address:
        raise OtpError("otp_email_missing", "Set the email that receives the delete OTP under Payroll settings first.")
    code = f"{secrets.randbelow(1_000_000):06d}" if ready else TEMP_CODE

    db.execute(delete(PayRunDeleteOtp).where(
        PayRunDeleteOtp.run_id == run_id, PayRunDeleteOtp.requested_by == viewer.id))
    otp = PayRunDeleteOtp(id=uuid.uuid4(), org_id=org_id, run_id=run_id, requested_by=viewer.id,
                          mode="email" if ready else "fixed", expires_at=_now() + TTL, code_hash="")
    otp.code_hash = _hash(otp.id, code)
    db.add(otp)
    db.flush()

    if ready:
        who = viewer.full_name or viewer.email
        sent = email_svc.send(
            address,
            f"OTP to delete payroll {run_label}: {code}",
            f"{who} asked to delete the payroll run for {run_label}.\n\n"
            f"OTP: {code}\n\nIt works for 10 minutes. If you did not expect this, do not share it.",
            org_id=org_id,
        )
        if not sent:
            db.rollback()
            raise OtpError("otp_not_sent", "The OTP email could not be sent. Check the mail (SMTP) settings and try again.", 502)
    db.commit()
    return {"mode": otp.mode, "sent_to": mask(address) if ready and address else None,
            "expires_in": int(TTL.total_seconds())}


def check(db: Session, viewer: User, run_id: uuid.UUID, code: str | None) -> None:
    """Accept the code for this run and person, or refuse. A right code is spent."""
    typed = (code or "").strip()
    if not typed:
        raise OtpError("otp_required", "Enter the OTP to delete this payroll run.")
    otp = db.scalar(select(PayRunDeleteOtp).where(
        PayRunDeleteOtp.run_id == run_id, PayRunDeleteOtp.requested_by == viewer.id,
    ).order_by(PayRunDeleteOtp.created_at.desc()))
    if otp is None:
        raise OtpError("otp_required", "Ask for an OTP first.")
    if _aware(otp.expires_at) < _now():
        raise OtpError("otp_expired", "That OTP has expired. Ask for a new one.")
    if otp.mode == "fixed" and smtp_ready(viewer.org_id):
        # Mail was set up after this code was given: the temporary code no longer counts.
        raise OtpError("otp_expired", "Email is now set up. Ask for a new OTP, it will be sent by email.")
    if otp.attempts >= MAX_ATTEMPTS:
        raise OtpError("otp_locked", "Too many wrong tries. Ask for a new OTP.")
    if not hmac.compare_digest(otp.code_hash, _hash(otp.id, typed)):
        otp.attempts += 1
        db.commit()
        left = MAX_ATTEMPTS - otp.attempts
        raise OtpError("otp_wrong", f"Wrong OTP. {left} {'try' if left == 1 else 'tries'} left." if left else
                       "Wrong OTP. Ask for a new one.")
    db.delete(otp)
    db.flush()
