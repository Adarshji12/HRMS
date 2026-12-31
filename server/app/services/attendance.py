"""Punch validation, geofence policy, worked minutes, and the nightly stamp job.

Owns every write to ``attendance_records`` that is *not* a regularisation —
Phase 2's approval path owns that one, and the two must not both claim a row.
The rule that keeps them apart is D-007, enforced in :func:`stamp_org_day`: a
row whose ``check_in_source`` or ``check_out_source`` is ``regularized`` is
never touched by anything derived. A human decision outranks a computed one, the
same way ``services/attribution.py`` already refuses to let the rule engine
overwrite a manual project assignment.

Three things a reader would otherwise get wrong:

**A punch outside every geofence is a success.** §2.2 is explicit and this
module implements it literally: the row is written, ``is_geo_verified_*`` is
``False``, ``check_in_distance_m`` records how far. The single exception is
``geofence_enforcement = 'required'``, which is also the only mode that can lock
a tenant out — see :func:`update_settings` and D-014. Denied geolocation is the
normal path, not the error path.

**A missing ``attendance_settings`` row means defaults, and stays missing.**
D-009. Reading policy never inserts, because a lazy insert turns every GET into
a write, races itself under two concurrent punches, and quietly un-does the
additive-only property of the migration for tenants that already existed.

**The stored ``status`` is a day classification, never a verdict about
punctuality.** D-010: the six-value enum is written nightly so a month-end
report for a whole company is one indexed scan; late/early/half-day *verdicts*
are computed in :func:`day_out` at read time against the shift in force that
day, and are never persisted.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status as http_status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings as app_settings
from app.db.session import SessionLocal
from app.models import (
    AttendanceRecord,
    AttendanceSettings,
    AttendanceStatus,
    GeofenceEnforcement,
    Holiday,
    LeaveApplication,
    ShortLeave,
    LeaveStatus,
    OfficeLocation,
    OptionalHolidayOptIn,
    Organization,
    PunchSource,
    RegularizationRequest,
    RegularizationStatus,
    Shift,
    ShiftAssignment,
    User,
    WorkSchedule,
)
from app.models.attendance import MAX_WORKED_MINUTES_PER_DAY
from app.schemas.attendance import AttendanceDayOut
from app.services import geofence

log = logging.getLogger(__name__)

#: How far back a punch-out is allowed to reach for an open check-in, in days.
#: One, not zero, because a night shift that starts at 22:00 clocks out on the
#: following local date and its attendance day is the date it *started* — see
#: ``Shift.is_night_shift``. Not two: past that, the honest answer is that
#: somebody forgot to punch out and the fix is a regularisation, not a
#: check-out stamped a day and a half late onto a row payroll already read.
PUNCH_OUT_LOOKBACK_DAYS = 1

#: Ceiling on the client-reported GPS accuracy the geofence will widen itself by.
#:
#: ``PunchIn.accuracy_m`` accepts up to 100 km, and widening the fence by the
#: device's own error estimate is deliberate — a ±500 m fix makes a hard fail
#: against a 200 m circle meaningless (§2.2). But the figure is supplied by the
#: client, and ``required`` is the one mode that actually blocks: uncapped, any
#: caller can send ``accuracy_m: 100000`` and walk through the only enforcement
#: this module has, from anywhere on earth. A kilometre is well past any honest
#: consumer GPS error and well short of "the geofence is decorative".
#:
#: Clamped here rather than in ``geofence.py`` on purpose: how far to trust a
#: client is policy, and that module is deliberately policy-free geometry.
MAX_ACCURACY_WIDENING_M = 1000

#: Ceiling on how much history one shift-assignment edit may re-stamp (D-010).
#: A backdated rota has to re-trigger the nightly job for the affected range or
#: it leaves stale ``half_day`` rows behind it, but an admin who types 1970 into
#: ``effective_from`` must not start a fifty-year recompute inside a request.
MAX_RESTAMP_DAYS = 400


# --------------------------------------------------------------------------- #
# Typed errors
#
# HTTPException with a ``{reason, message}`` detail, following
# ``services/subscriptions.py``. Spec §2.2 requires the refusal in ``required``
# mode to be "a clear, agent-style typed error the frontend can render, not a
# raw 4xx", and D-014 requires the same of the settings guard. Raising from the
# service rather than the router is what keeps the handlers thin: the rule and
# its wording live in one place, and no future endpoint can reintroduce a bare
# 400 by calling the service and inventing its own message.
# --------------------------------------------------------------------------- #


def _refuse(code: int, reason: str, message: str, **extra: object) -> HTTPException:
    return HTTPException(code, detail={"reason": reason, "message": message, **extra})


# --------------------------------------------------------------------------- #
# Time in the organisation's own calendar
# --------------------------------------------------------------------------- #


def tz_for(name: str | None) -> ZoneInfo:
    """The org's timezone, falling back to UTC on an unknown name.

    Duplicated in spirit from ``services/reports.py`` and deliberately not
    imported from it: ``reports`` pulls in the whole reporting stack, and the
    nightly job must be importable by the scheduler without it.
    """
    try:
        return ZoneInfo(name or "UTC")
    except Exception:
        return ZoneInfo("UTC")


def as_utc(value: datetime | None) -> datetime | None:
    """Attach UTC to a naive timestamp read back from the database.

    SQLite has no timezone type, so ``DateTime(timezone=True)`` round-trips as a
    naive datetime there while Postgres returns an aware one. Every arithmetic
    site below would otherwise be one dialect away from a
    ``TypeError: can't subtract offset-naive and offset-aware datetimes`` that
    only shows up in production.
    """
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def local_day(org: Organization, at: datetime | None = None) -> date:
    """The attendance day, in the organisation's timezone — never UTC midnight."""
    moment = as_utc(at) or datetime.now(timezone.utc)
    return moment.astimezone(tz_for(org.timezone)).date()


def _local_dt(day: date, hhmm: str, tz: ZoneInfo) -> datetime:
    hour, minute = (int(part) for part in hhmm.split(":"))
    return datetime.combine(day, time(hour=hour, minute=minute), tzinfo=tz)


# --------------------------------------------------------------------------- #
# Policy (D-009, D-014)
# --------------------------------------------------------------------------- #


def enforcement_for(
    db: Session,
    org_id: uuid.UUID,
    *,
    work_mode: str | None = None,
    user: User | None = None,
) -> str:
    """The geofence mode that applies to one punch.

    Three things decide it, in order of authority:

    1. **The employee.** ``can_punch_anywhere`` is an exemption, not a
       preference — a field engineer is at a different site every day and the
       fence has nothing true to say about them. It wins over any policy.
    2. **The declared work mode.** Fencing somebody who has just told you they
       are at a client's office asks a question whose answer you already have.
    3. **The org policy**, which is what every punch got before work modes
       existed and what the desktop agent still gets, since it observes a
       session starting without knowing whose desk it is on.

    **Never inserts.** D-009: a missing ``attendance_settings`` row is a legal,
    permanent state meaning "this tenant has not decided", and lazily writing
    one here would make a GET a write, race itself under two simultaneous
    punches, and hand every existing tenant a row the additive migration
    deliberately did not create for them.
    """
    if user is not None and user.id in geo_exempt_ids(db, org_id, [user.id]):
        return GeofenceEnforcement.OFF.value
    row = db.get(AttendanceSettings, org_id)
    if row is not None:
        return row.geofence_for(work_mode)
    return app_settings.geofence_enforcement_default


def geo_exempt_ids(db: Session, org_id: uuid.UUID, user_ids: list[uuid.UUID]) -> set[uuid.UUID]:
    """The people whose punches are not measured against an office.

    "Punch from anywhere" people, and those HR allotted Manual (or Biometric) attendance without
    the Site method: manual attendance is a punch from wherever the person is, so "outside the
    office" says nothing about it. Same rule as the selfie (:func:`branch_needs_selfie`).
    People with no method set are fenced as before.
    """
    if not user_ids:
        return set()
    from app.models import EmployeeProfile

    out = set(db.scalars(select(User.id).where(User.org_id == org_id, User.id.in_(user_ids), User.can_punch_anywhere.is_(True))))
    for uid, methods in db.execute(
        select(EmployeeProfile.user_id, EmployeeProfile.attendance_methods).where(EmployeeProfile.user_id.in_(user_ids))
    ):
        chosen = [m.strip() for m in (methods or "").split(",") if m.strip()]
        if chosen and "site" not in chosen:
            out.add(uid)
    return out


def require_manual_allowed(db: Session, org_id: uuid.UUID, source: str) -> None:
    """Refuse a button punch the company has switched off.

    Only the two channels an employee presses a button on are checked: ``web`` (the
    dashboard) and ``mobile_web`` (the phone app). A desktop-agent or device punch is
    another method with its own switch and is never refused here. A company that never
    opened the settings has no row, and every manual channel is on.
    """
    if source not in ("web", "mobile_web"):
        return
    row = db.get(AttendanceSettings, org_id)
    if row is None:
        return
    off = (
        not row.manual_enabled
        or (source == "web" and not row.manual_web_enabled)
        or (source == "mobile_web" and not row.manual_mobile_enabled)
    )
    if off:
        where = "on the web dashboard" if source == "web" else "in the mobile app"
        raise _refuse(
            http_status.HTTP_403_FORBIDDEN,
            "manual_attendance_off",
            f"Manual check-in and check-out {where} is switched off for this company. Ask an administrator.",
        )


def active_locations(db: Session, org_id: uuid.UUID) -> list[OfficeLocation]:
    return list(
        db.scalars(
            select(OfficeLocation)
            .where(
                OfficeLocation.org_id == org_id,
                OfficeLocation.is_active.is_(True),
                # A site that has not been mapped yet cannot verify anybody.
                OfficeLocation.lat.is_not(None),
                OfficeLocation.lng.is_not(None),
            )
            .order_by(OfficeLocation.name)
        ).all()
    )


def fences_for(db: Session, org_id: uuid.UUID) -> list[geofence.Fence]:
    """Office rows flattened into the DB-free shape ``geofence`` works in.

    This one comprehension is the entire reason ``services/geofence.py`` can
    stay import-clean and unit-testable without a session.
    """
    return [
        geofence.Fence(
            id=row.id,
            name=row.name,
            lat=row.lat,
            lng=row.lng,
            # A location row always carries a radius, but the config fallback is
            # what spec §11 promises ``DEFAULT_GEOFENCE_RADIUS_M`` is for, and a
            # zero left by a bad import must not silently become a fence nobody
            # can stand inside.
            radius_m=row.radius_m or app_settings.default_geofence_radius_m,
        )
        for row in active_locations(db, org_id)
    ]


def employee_counts_by_place(db: Session, org_id: uuid.UUID) -> dict[str, int]:
    """Active employees per work-location name (lower-cased).

    An employee's place is the free-text *Work location* on their HR record, so a branch or a
    site is matched by name. Left-company accounts are not counted.
    """
    from sqlalchemy import func, select

    from app.models import EmployeeProfile, User

    rows = db.execute(
        select(func.lower(func.trim(EmployeeProfile.work_location)), func.count())
        .join(User, User.id == EmployeeProfile.user_id)
        .where(EmployeeProfile.org_id == org_id, User.is_active.is_(True),
               EmployeeProfile.work_location.is_not(None))
        .group_by(func.lower(func.trim(EmployeeProfile.work_location)))
    ).all()
    return {name: n for name, n in rows if name}


def place_headcount(counts: dict[str, int], *names: str | None) -> int:
    """Sum the counts for these names once each, so a site named like its branch is not doubled."""
    return sum(counts.get(n, 0) for n in {(x or "").strip().lower() for x in names} if n)


def update_settings(
    db: Session,
    org_id: uuid.UUID,
    enforcement: str | None,
    *,
    per_mode: dict[str, str | None] | None = None,
    overtime: dict[str, object] | None = None,
    methods: dict[str, object] | None = None,
) -> AttendanceSettings:
    """Write the org's attendance policy, refusing the one setting that bricks it.

    **D-014.** Switching to ``required`` with zero active office locations locks
    every employee in the tenant out of punching, permanently and silently, from
    an admin screen that gives no hint that is what just happened. The refusal is
    a typed error rather than a bare 422 precisely so the console can render the
    fix ("add an office location first") instead of the failure.

    This is also the only place that *creates* the settings row — an explicit
    write by an administrator, which is exactly the event D-009 says a row may
    come into existence for.
    """
    row = db.get(AttendanceSettings, org_id)
    target = enforcement if enforcement is not None else (
        row.geofence_enforcement if row else app_settings.geofence_enforcement_default
    )

    if target == GeofenceEnforcement.REQUIRED.value:
        count = len(active_locations(db, org_id))
        if count == 0:
            raise _refuse(
                http_status.HTTP_409_CONFLICT,
                "geofence_required_without_locations",
                "Add at least one active office location before requiring geofenced "
                "punches — otherwise nobody in this organisation can punch in at all.",
                active_location_count=0,
            )

    if row is None:
        row = AttendanceSettings(org_id=org_id, geofence_enforcement=target)
        db.add(row)
    else:
        row.geofence_enforcement = target

    # Per-mode overrides. "inherit" is how the API says NULL — see
    # _MODE_POLICY_PATTERN — and a key absent from the dict means "leave it".
    #
    # D-014 is deliberately NOT re-checked per mode: `required` on Office with
    # no offices is caught by the same guard above only when the org policy is
    # also required, so it is checked explicitly here instead. Without it an
    # administrator could lock the tenant out through the back door.
    for field, value in (per_mode or {}).items():
        if value is None:
            continue
        resolved = None if value == "inherit" else value
        if resolved == GeofenceEnforcement.REQUIRED.value and not active_locations(db, org_id):
            raise _refuse(
                http_status.HTTP_409_CONFLICT,
                "geofence_required_without_locations",
                "Add at least one active office location before requiring geofenced "
                "punches for a work mode — otherwise nobody using that mode can "
                "punch in at all.",
                active_location_count=0,
            )
        setattr(row, field, resolved)

    for field, value in {**(overtime or {}), **(methods or {})}.items():
        if value is not None:
            setattr(row, field, value)

    db.flush()
    return row


# --------------------------------------------------------------------------- #
# Shifts (D-011)
# --------------------------------------------------------------------------- #


def shift_on(db: Session, org_id: uuid.UUID, user_id: uuid.UUID, day: date) -> Shift | None:
    """The shift in force for one person on one date, or None if unassigned.

    Effective-dated lookup rather than a current-value pointer, because the
    nightly job recomputes past dates and "which shift were they on on 14 March"
    is a question a ``users.shift_id`` column answers with today's answer.
    """
    assignment = db.scalars(
        select(ShiftAssignment)
        .where(
            ShiftAssignment.org_id == org_id,
            ShiftAssignment.user_id == user_id,
            ShiftAssignment.effective_from <= day,
            (ShiftAssignment.effective_to.is_(None)) | (ShiftAssignment.effective_to >= day),
        )
        .order_by(ShiftAssignment.effective_from.desc())
        .limit(1)
    ).first()
    if assignment is None:
        return None
    shift = db.get(Shift, assignment.shift_id)
    # Defensive on org: shift_id has a RESTRICT FK so it cannot dangle, but a
    # cross-tenant read here would be a data leak rather than a missing row.
    if shift is None or shift.org_id != org_id:
        return None
    return shift


def assign_shift(
    db: Session,
    org: Organization,
    user_id: uuid.UUID,
    shift_id: uuid.UUID,
    effective_from: date,
    effective_to: date | None = None,
) -> ShiftAssignment:
    """Put someone on a shift from a date, closing whatever they were on.

    The previous open row is closed at ``effective_from - 1`` rather than left
    to overlap. SQLite cannot express the Postgres EXCLUDE constraint that would
    forbid overlap outright (see the model), so the service is what keeps the
    history a partition; the unique constraint on
    ``(user_id, effective_from)`` catches the double-submit that would slip past
    a read-then-write.

    Backdating re-stamps the affected range, per **D-010**: ``half_day`` is a
    *stored* decision made against the shift in force, so a corrected rota that
    does not re-trigger the job leaves stale half-days behind it — the exact
    consequence the ruling says Phase 1 owes.
    """
    if effective_to is not None and effective_to < effective_from:
        raise _refuse(
            http_status.HTTP_422_UNPROCESSABLE_ENTITY,
            "invalid_effective_range",
            "A shift assignment cannot end before it starts.",
        )

    shift = db.get(Shift, shift_id)
    if shift is None or shift.org_id != org.id:
        raise _refuse(http_status.HTTP_404_NOT_FOUND, "shift_not_found", "Shift not found.")
    person = db.get(User, user_id)
    if person is None or person.org_id != org.id:
        raise _refuse(
            http_status.HTTP_404_NOT_FOUND, "employee_not_found", "Employee not found."
        )

    open_rows = db.scalars(
        select(ShiftAssignment).where(
            ShiftAssignment.org_id == org.id,
            ShiftAssignment.user_id == user_id,
            ShiftAssignment.effective_from < effective_from,
            (ShiftAssignment.effective_to.is_(None))
            | (ShiftAssignment.effective_to >= effective_from),
        )
    ).all()
    for row in open_rows:
        row.effective_to = effective_from - timedelta(days=1)

    assignment = ShiftAssignment(
        org_id=org.id,
        user_id=user_id,
        shift_id=shift_id,
        effective_from=effective_from,
        effective_to=effective_to,
    )
    db.add(assignment)
    db.flush()

    today = local_day(org)
    if effective_from < today:
        end = min(effective_to or today - timedelta(days=1), today - timedelta(days=1))
        # only_existing: fix the days this person already has, and do not invent
        # a week of absences for a rota correction.
        restamp_range(
            db, org, effective_from, end, user_ids=[user_id], only_existing=True
        )

    return assignment


# --------------------------------------------------------------------------- #
# Worked minutes (D-012)
# --------------------------------------------------------------------------- #


def worked_minutes_between(check_in: datetime | None, check_out: datetime | None) -> int:
    """Minutes between two punches, clamped to ``MAX_WORKED_MINUTES_PER_DAY``.

    Zero, not None, when the day is still open: the column feeds ``SUM()`` over
    a month and a NULL would make every aggregate in the module coalesce.

    The cap is the point. A forgotten check-out that a regularisation later
    stamps at 23:59 would otherwise book sixteen-plus hours of overtime for
    somebody who went home at six, and payroll reads this column. Negative spans
    — a check-out before the check-in, which only a bad correction can produce —
    clamp to zero rather than subtracting from the month.
    """
    start, end = as_utc(check_in), as_utc(check_out)
    if start is None or end is None:
        return 0
    minutes = int((end - start).total_seconds() // 60)
    return max(0, min(minutes, MAX_WORKED_MINUTES_PER_DAY))


# --------------------------------------------------------------------------- #
# Punching (§2.2)
# --------------------------------------------------------------------------- #


@dataclass
class PunchOutcome:
    """What a punch produced: the row, the geofence verdict, the policy applied."""

    record: AttendanceRecord
    verdict: geofence.GeoVerdict
    enforcement: str


def _geo_for_punch(
    db: Session,
    org_id: uuid.UUID,
    lat: float | None,
    lng: float | None,
    accuracy_m: int | None,
    enforcement: str,
) -> geofence.GeoVerdict:
    """Resolve the geofence, refusing only in ``required`` mode.

    ``off`` skips the distance computation entirely rather than computing it and
    ignoring the answer: a fully remote tenant would otherwise accumulate a
    ``check_in_distance_m`` on every row measured against offices whose whole
    point is that they do not apply.
    """
    if enforcement == GeofenceEnforcement.OFF.value:
        return geofence.GeoVerdict(is_verified=False)

    margin = min(max(0, accuracy_m or 0), MAX_ACCURACY_WIDENING_M)
    verdict = geofence.resolve(lat, lng, fences_for(db, org_id), margin)

    if enforcement != GeofenceEnforcement.REQUIRED.value:
        return verdict

    if lat is None or lng is None:
        raise _refuse(
            http_status.HTTP_403_FORBIDDEN,
            "location_required",
            "This organisation requires a location to punch. Allow location access "
            "in your browser and try again.",
            enforcement=enforcement,
        )
    if not verdict.is_verified:
        raise _refuse(
            http_status.HTTP_403_FORBIDDEN,
            "outside_geofence",
            (
                f"You appear to be {verdict.distance_m} m from "
                f"{verdict.office_name}. Punch from an office location, or ask "
                f"your manager to regularise this day."
                if verdict.distance_m is not None
                else "No office location is configured to verify this punch against."
            ),
            distance_m=verdict.distance_m,
            nearest_office_name=verdict.office_name,
            enforcement=enforcement,
        )
    return verdict


def require_at_site(
    db: Session,
    org: Organization,
    user: User,
    *,
    lat: float | None,
    lng: float | None,
    accuracy_m: int | None,
    source: str,
) -> None:
    """Refuse a button punch from somebody restricted to Site / Geofencing who is not at their site.

    Applies when the company has the Site method switched on and this person's HR record lists
    ``site`` among their allowed methods. Their site is the branch they work from: they must be
    inside the radius of one of that branch's pinned, active locations. "Punch from anywhere"
    people are exempt, and so are desktop-agent and device punches, which carry no position.
    """
    if source not in ("web", "mobile_web") or user.can_punch_anywhere:
        return
    settings_row = db.get(AttendanceSettings, org.id)
    if settings_row is None or not settings_row.site_enabled:
        return

    from app.models import Branch, EmployeeProfile

    profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == user.id))
    if profile is None or "site" not in (profile.attendance_methods or "").split(","):
        return

    place = (profile.work_location or "").strip().lower()
    if not place:
        raise _refuse(
            http_status.HTTP_403_FORBIDDEN, "site_not_assigned",
            "You are set to punch from a site, but no branch is assigned to you. Ask HR to set your attendance branch.",
        )
    branch = db.scalar(select(Branch).where(Branch.org_id == org.id, func.lower(Branch.name) == place))
    sites = [
        row for row in active_locations(db, org.id)
        if (branch is not None and row.branch_id == branch.id) or row.name.strip().lower() == place
    ]
    if not sites:
        raise _refuse(
            http_status.HTTP_403_FORBIDDEN, "site_not_pinned",
            f"{profile.work_location} has no pinned location to punch against yet. Ask an administrator to add one.",
        )
    if lat is None or lng is None:
        raise _refuse(
            http_status.HTTP_403_FORBIDDEN, "location_required",
            "Your site must confirm where you are. Allow location access in your browser and try again.",
        )
    fences = [
        geofence.Fence(id=row.id, name=row.name, lat=row.lat, lng=row.lng,
                       radius_m=row.radius_m or app_settings.default_geofence_radius_m)
        for row in sites
    ]
    margin = min(max(0, accuracy_m or 0), MAX_ACCURACY_WIDENING_M)
    verdict = geofence.resolve(lat, lng, fences, margin)
    if not verdict.is_verified:
        raise _refuse(
            http_status.HTTP_403_FORBIDDEN, "outside_site",
            f"You are {verdict.distance_m} m from {verdict.office_name}, outside its radius. "
            "Punching is only allowed at your site.",
            distance_m=verdict.distance_m, nearest_office_name=verdict.office_name,
        )


def branch_needs_selfie(db: Session, org: Organization, user: User) -> bool:
    """Whether the branch this person works from asks for a selfie at punch-in."""
    from app.models import Branch, EmployeeProfile

    profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == user.id))
    # The method HR allotted decides: someone set to Manual (or Biometric) punches
    # without the branch's selfie. Only the Site method, or no method set, takes it.
    methods = [m.strip() for m in ((profile.attendance_methods if profile else "") or "").split(",") if m.strip()]
    if methods and "site" not in methods:
        return False
    place = ((profile.work_location if profile else "") or "").strip().lower()
    if not place:
        return False
    branch = db.scalar(select(Branch).where(Branch.org_id == org.id, func.lower(Branch.name) == place))
    if branch is None:
        site = db.scalar(select(OfficeLocation).where(OfficeLocation.org_id == org.id, func.lower(OfficeLocation.name) == place))
        branch = db.get(Branch, site.branch_id) if site is not None and site.branch_id else None
    return bool(branch is not None and branch.selfie_required)


_SELFIE_MAX_BYTES = 1_500_000


def _selfie_bytes(data_url: str) -> bytes:
    """Decode a JPEG/PNG data URL, refusing anything else or anything oversized."""
    import base64
    import binascii

    head, _, body = (data_url or "").partition(",")
    if not head.startswith("data:image/") or ";base64" not in head or not body:
        raise _refuse(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "selfie_invalid", "That photo could not be read. Take it again.")
    try:
        raw = base64.b64decode(body, validate=False)
    except (binascii.Error, ValueError):
        raise _refuse(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "selfie_invalid", "That photo could not be read. Take it again.") from None
    if not (raw.startswith(b"\xff\xd8\xff") or raw.startswith(b"\x89PNG")) or len(raw) > _SELFIE_MAX_BYTES:
        raise _refuse(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "selfie_invalid", "The photo must be a JPEG or PNG under 1.5 MB. Take it again.")
    return raw


def selfie_path(org_id: uuid.UUID, record_id: uuid.UUID):
    return app_settings.storage_dir / "selfies" / str(org_id) / f"{record_id}-in.jpg"


def require_selfie(db: Session, org: Organization, user: User, *, selfie: str | None, source: str) -> bytes | None:
    """The decoded selfie when this punch needs one; refuses a punch that arrives without it."""
    if source not in ("web", "mobile_web") or not branch_needs_selfie(db, org, user):
        return None
    if not selfie:
        raise _refuse(
            http_status.HTTP_403_FORBIDDEN, "selfie_required",
            "Your branch asks for a selfie when you punch in. Take one to continue.",
        )
    return _selfie_bytes(selfie)


def require_registered_ip(db: Session, org: Organization, user: User, *, ip: str | None, source: str) -> None:
    """Refuse a manual punch that does not come from the employee's registered Wi-Fi / IP address.

    Applies when the company has the Wi-Fi / IP check on and this person's HR record lists ``manual``
    among their methods. ``allowed_ips`` holds addresses or CIDR ranges; the caller's address, as
    the proxy reports it, has to fall inside one of them.
    """
    if source not in ("web", "mobile_web"):
        return
    settings_row = db.get(AttendanceSettings, org.id)
    if settings_row is None or not settings_row.manual_ip_enabled:
        return

    import ipaddress

    from app.models import EmployeeProfile

    profile = db.scalar(select(EmployeeProfile).where(EmployeeProfile.user_id == user.id))
    if profile is None or "manual" not in (profile.attendance_methods or "").split(","):
        return
    entries = [part.strip() for part in (profile.allowed_ips or "").split(",") if part.strip()]
    if not entries:
        raise _refuse(
            http_status.HTTP_403_FORBIDDEN, "ip_not_registered",
            "Your punch is tied to your office Wi-Fi, but no IP address is registered for you. Ask HR to add one.",
        )
    try:
        caller = ipaddress.ip_address((ip or "").strip())
    except ValueError:
        caller = None
    for entry in entries:
        try:
            if caller is not None and caller in ipaddress.ip_network(entry, strict=False):
                return
        except ValueError:
            continue
    raise _refuse(
        http_status.HTTP_403_FORBIDDEN, "ip_not_allowed",
        f"You are not on your office Wi-Fi (your address is {ip or 'unknown'}). Connect to it and try again.",
        ip=ip,
    )


def record_for(
    db: Session, org_id: uuid.UUID, user_id: uuid.UUID, day: date
) -> AttendanceRecord | None:
    return db.scalar(
        select(AttendanceRecord).where(
            AttendanceRecord.org_id == org_id,
            AttendanceRecord.user_id == user_id,
            AttendanceRecord.date == day,
        )
    )


def punch_in(
    db: Session,
    org: Organization,
    user: User,
    *,
    lat: float | None = None,
    lng: float | None = None,
    accuracy_m: int | None = None,
    source: str = PunchSource.WEB.value,
    note: str | None = None,
    work_mode: str | None = None,
    ip: str | None = None,
    selfie: str | None = None,
    at: datetime | None = None,
) -> PunchOutcome:
    """Record a check-in for today, in the organisation's local calendar."""
    now = as_utc(at) or datetime.now(timezone.utc)
    day = local_day(org, now)
    # The selfie comes first: the camera opens, then the location is checked against the site.
    photo = require_selfie(db, org, user, selfie=selfie, source=source)
    require_at_site(db, org, user, lat=lat, lng=lng, accuracy_m=accuracy_m, source=source)
    require_registered_ip(db, org, user, ip=ip, source=source)
    enforcement = enforcement_for(db, org.id, work_mode=work_mode, user=user)
    verdict = _geo_for_punch(db, org.id, lat, lng, accuracy_m, enforcement)

    record = record_for(db, org.id, user.id, day)
    if record is not None:
        if record.check_in_source == PunchSource.REGULARIZED.value:
            # D-007 in the other direction: an approved correction is a human
            # decision about this day, and a later punch must not silently
            # overwrite it either.
            raise _refuse(
                http_status.HTTP_409_CONFLICT,
                "day_regularized",
                "This day has an approved regularisation. Ask your manager to "
                "correct it again rather than punching over it.",
            )
        if record.check_in_at is not None:
            raise _refuse(
                http_status.HTTP_409_CONFLICT,
                "already_punched_in",
                "You have already punched in today.",
                check_in_at=as_utc(record.check_in_at).isoformat(),
            )
    else:
        record = AttendanceRecord(
            org_id=org.id,
            user_id=user.id,
            date=day,
            # D-020: set explicitly even though the column defaults to the same
            # value. The default is right *here* — a row exists because somebody
            # punched — and a trap everywhere else, so every row this module
            # creates states its status rather than inheriting one.
            status=AttendanceStatus.PRESENT.value,
            worked_minutes=0,
        )
        db.add(record)

    record.check_in_at = now
    record.check_in_lat = lat
    record.check_in_lng = lng
    record.is_geo_verified_in = verdict.is_verified
    record.check_in_distance_m = verdict.distance_m
    record.check_in_ip = ip
    if photo is not None:
        db.flush()
        target = selfie_path(org.id, record.id)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(photo)
        record.check_in_selfie = f"selfies/{org.id}/{record.id}-in.jpg"
    record.check_in_source = source
    if note:
        record.note = note
    # The declaration stands even when the fence is off for it — a manager
    # reading the day back needs to know the person said "client site", not
    # merely that nothing was measured.
    if work_mode:
        record.work_mode = work_mode
    # Re-stated rather than assumed: a row created by a previous nightly run as
    # `absent` and punched into afterwards (a late-running job, a backfilled
    # day) must not keep the absence.
    record.status = AttendanceStatus.PRESENT.value
    db.flush()
    return PunchOutcome(record=record, verdict=verdict, enforcement=enforcement)


def punch_out(
    db: Session,
    org: Organization,
    user: User,
    *,
    lat: float | None = None,
    lng: float | None = None,
    accuracy_m: int | None = None,
    source: str = PunchSource.WEB.value,
    note: str | None = None,
    ip: str | None = None,
    at: datetime | None = None,
) -> PunchOutcome:
    """Close today's open check-in, or yesterday's if a night shift is running."""
    now = as_utc(at) or datetime.now(timezone.utc)
    day = local_day(org, now)

    record = record_for(db, org.id, user.id, day)
    if record is None or record.check_in_at is None:
        # A night shift's attendance day is the date it started, so an 06:00
        # check-out belongs to yesterday's row. Only an *open* one: a closed
        # yesterday must not be reopened by today's stray tap — and only a night
        # shift's: after midnight a day shift's open check-in is a missed check-out,
        # and the new day starts with a fresh check-in.
        for back in range(1, PUNCH_OUT_LOOKBACK_DAYS + 1):
            candidate = record_for(db, org.id, user.id, day - timedelta(days=back))
            if (
                candidate is not None
                and candidate.check_in_at is not None
                and candidate.check_out_at is None
                and is_night(DayContext(db, org, candidate.date, [user.id]).shifts.shift_for(user.id, candidate.date))
            ):
                record = candidate
                break

    if record is None or record.check_in_at is None:
        raise _refuse(
            http_status.HTTP_409_CONFLICT,
            "not_punched_in",
            "You have not punched in, so there is nothing to punch out of. "
            "Ask your manager to regularise the day if you forgot.",
        )
    # Only the check-*out* half is guarded, deliberately. A regularised check-in
    # with the day still open is the ordinary "I forgot to punch in this morning
    # and my manager fixed it" case, and refusing the evening punch would force a
    # second regularisation for a punch nobody has decided anything about. An
    # already-regularised check-out is different: a human has ruled on when this
    # person left, and a later tap must not overwrite that ruling.
    if record.check_out_source == PunchSource.REGULARIZED.value:
        raise _refuse(
            http_status.HTTP_409_CONFLICT,
            "day_regularized",
            "This day has an approved regularisation. Ask your manager to "
            "correct it again rather than punching over it.",
        )
    if record.check_out_at is not None:
        raise _refuse(
            http_status.HTTP_409_CONFLICT,
            "already_punched_out",
            "You have already punched out for this day.",
            check_out_at=as_utc(record.check_out_at).isoformat(),
        )

    # Resolved here rather than at the top of the function, because the rule
    # depends on what this person declared *this morning* — punching out of a
    # work-from-home day must not be fenced against the office just because the
    # check-out body carries no mode of its own. That means the record has to be
    # found first, so the geofence check moved below the lookup.
    enforcement = enforcement_for(db, org.id, work_mode=record.work_mode, user=user)
    verdict = _geo_for_punch(db, org.id, lat, lng, accuracy_m, enforcement)

    record.check_out_at = now
    record.check_out_lat = lat
    record.check_out_lng = lng
    record.is_geo_verified_out = verdict.is_verified
    record.check_out_distance_m = verdict.distance_m
    record.check_out_ip = ip
    record.check_out_source = source
    if note:
        record.note = note
    record.worked_minutes = worked_minutes_between(record.check_in_at, record.check_out_at)
    db.flush()
    # The day is classified as soon as it is closed, with the nightly job's own
    # rules, so a punch in and straight out reads Absent now rather than Present
    # until tomorrow. The nightly job still re-derives it against the shift in force.
    if record.check_in_source != PunchSource.REGULARIZED.value:
        record.status = classify(DayContext(db, org, record.date, [user.id]), user, record)
        db.flush()
    return PunchOutcome(record=record, verdict=verdict, enforcement=enforcement)


# --------------------------------------------------------------------------- #
# Read models — the verdicts D-010 says are never stored
# --------------------------------------------------------------------------- #


def day_out(
    record: AttendanceRecord,
    org: Organization,
    shift: Shift | None = None,
    *,
    user_name: str | None = None,
    include_user: bool = False,
    has_pending_regularization: bool = False,
    leave_sessions: frozenset[str] | set[str] = frozenset(),
    geo_exempt: bool = False,
) -> AttendanceDayOut:
    """One calendar cell: the stored row plus the punctuality verdicts.

    ``leave_sessions`` is the approved leave that day (``full``, ``first_half``, ``second_half``, see
    :func:`approved_leave_sessions`): leave in the morning is not a late arrival, leave in the
    afternoon is not an early departure.

    Late and early-out are computed here, on every read, against the shift that
    was in force on ``record.date`` — never read from a column. A stored copy
    goes stale the moment a rota is backdated, and backdating a rota is routine.
    """
    tz = tz_for(org.timezone)
    check_in = as_utc(record.check_in_at)
    check_out = as_utc(record.check_out_at)

    is_late = False
    late_minutes = 0
    is_early_out = False
    early_out_minutes = 0

    # A flexi shift is never late or early out: only the hours worked decide its day.
    if shift is not None and not shift.is_flexi:
        shift_start = _local_dt(record.date, shift.start_time, tz)
        shift_end = _local_dt(record.date, shift.end_time, tz)
        # A night shift ends on the following local date. ``<=`` rather than
        # ``<`` so a 22:00-22:00 shift is a full day rather than an instant —
        # the tie the model's ``is_night_shift`` column exists to break.
        if shift.is_night_shift or shift_end <= shift_start:
            shift_end += timedelta(days=1)

        on_leave = record.status == AttendanceStatus.ON_LEAVE.value or "full" in leave_sessions
        # An approved short leave moves the line: ``short_late:120`` allows arrival up to two hours
        # after the shift start, ``short_early:120`` departure up to two hours before its end.
        short_late = short_early = 0
        for token in leave_sessions:
            if token.startswith("short_late:"):
                short_late = max(short_late, int(token.split(":", 1)[1]))
            elif token.startswith("short_early:"):
                short_early = max(short_early, int(token.split(":", 1)[1]))
        if check_in is not None and not on_leave and "first_half" not in leave_sessions:
            # Whole minutes: with a 15-minute grace on a 09:30 shift, 09:45:59 is still on time and
            # 09:46 is late. The seconds of a punch are not part of the policy anyone writes.
            local_in = check_in.astimezone(tz).replace(second=0, microsecond=0)
            allowed = timedelta(minutes=short_late) if short_late else timedelta(minutes=shift.grace_minutes)
            if local_in > shift_start + allowed:
                is_late = True
                # Counted from the shift start, not from the end of grace: grace
                # decides *whether* somebody is late, not how late they were,
                # and a payroll report that says "5 minutes late" for a 20-minute
                # arrival under a 15-minute grace is simply wrong.
                late_minutes = int((local_in - shift_start).total_seconds() // 60)

        if check_out is not None and not on_leave and "second_half" not in leave_sessions:
            local_out = check_out.astimezone(tz)
            if local_out < shift_end - timedelta(minutes=short_early):
                is_early_out = True
                early_out_minutes = int((shift_end - local_out).total_seconds() // 60)

    return AttendanceDayOut(
        date=record.date,
        status=record.status,
        check_in_at=check_in,
        check_out_at=check_out,
        check_in_source=record.check_in_source,
        check_out_source=record.check_out_source,
        worked_minutes=record.worked_minutes,
        is_geo_verified_in=record.is_geo_verified_in,
        is_geo_verified_out=record.is_geo_verified_out,
        geo_exempt=geo_exempt,
        check_in_distance_m=record.check_in_distance_m,
        check_out_distance_m=record.check_out_distance_m,
        has_selfie=bool(record.check_in_selfie),
        work_mode=record.work_mode,
        note=record.note,
        shift_id=shift.id if shift else None,
        shift_name=shift.name if shift else None,
        shift_start_time=shift.start_time if shift else None,
        shift_end_time=shift.end_time if shift else None,
        is_late=is_late,
        late_minutes=late_minutes,
        is_early_out=is_early_out,
        early_out_minutes=early_out_minutes,
        short_leave=(
            "late_arrival" if any(t.startswith("short_late:") for t in leave_sessions)
            else "early_leaving" if any(t.startswith("short_early:") for t in leave_sessions) else None
        ),
        is_missing_punch=check_in is not None and check_out is None,
        is_regularized=(
            record.regularization_id is not None
            or PunchSource.REGULARIZED.value
            in (record.check_in_source, record.check_out_source)
        ),
        has_pending_regularization=has_pending_regularization,
        user_id=record.user_id if include_user else None,
        user_name=user_name if include_user else None,
    )


def history(
    db: Session,
    org: Organization,
    user_ids: list[uuid.UUID],
    start: date,
    end: date,
    *,
    include_user: bool = False,
) -> list[AttendanceDayOut]:
    """Attendance days for a set of people over an inclusive date range.

    Every lookup the per-day view needs — shift assignments, names, pending
    regularisations — is fetched once for the whole range rather than per row.
    A month view for a fifty-person team is otherwise fifteen hundred round
    trips, which is the shape of slow that only shows up on a real tenant.
    """
    if not user_ids or end < start:
        return []

    records = list(
        db.scalars(
            select(AttendanceRecord)
            .where(
                AttendanceRecord.org_id == org.id,
                AttendanceRecord.user_id.in_(user_ids),
                AttendanceRecord.date >= start,
                AttendanceRecord.date <= end,
            )
            .order_by(AttendanceRecord.date, AttendanceRecord.user_id)
        ).all()
    )
    if not records:
        return []

    names = {
        row[0]: row[1]
        for row in db.execute(
            select(User.id, User.full_name).where(
                User.org_id == org.id, User.id.in_(user_ids)
            )
        )
    }
    resolver = ShiftResolver(db, org.id, user_ids)
    pending = {
        (row[0], row[1])
        for row in db.execute(
            select(RegularizationRequest.user_id, RegularizationRequest.date).where(
                RegularizationRequest.org_id == org.id,
                RegularizationRequest.user_id.in_(user_ids),
                RegularizationRequest.date >= start,
                RegularizationRequest.date <= end,
                RegularizationRequest.status == RegularizationStatus.PENDING.value,
            )
        )
    }

    leave = approved_leave_sessions(db, org.id, user_ids, start, end)
    exempt = geo_exempt_ids(db, org.id, user_ids)

    return [
        day_out(
            record,
            org,
            resolver.shift_for(record.user_id, record.date),
            user_name=names.get(record.user_id),
            include_user=include_user,
            has_pending_regularization=(record.user_id, record.date) in pending,
            leave_sessions=leave.get((record.user_id, record.date), frozenset()),
            geo_exempt=record.user_id in exempt,
        )
        for record in records
    ]


def approved_leave_sessions(
    db: Session, org_id: uuid.UUID, user_ids: list[uuid.UUID], start: date, end: date
) -> dict[tuple[uuid.UUID, date], set[str]]:
    """Approved leave per (person, day) in the range: ``full``, ``first_half`` or ``second_half``.

    One query for the whole range. A day can hold both halves (two half-day applications).
    """
    out: dict[tuple[uuid.UUID, date], set[str]] = {}
    if not user_ids or end < start:
        return out
    rows = db.scalars(
        select(LeaveApplication).where(
            LeaveApplication.org_id == org_id,
            LeaveApplication.user_id.in_(user_ids),
            LeaveApplication.status == LeaveStatus.APPROVED.value,
            LeaveApplication.start_date <= end,
            LeaveApplication.end_date >= start,
        )
    ).all()
    for short in db.scalars(
        select(ShortLeave).where(
            ShortLeave.org_id == org_id, ShortLeave.user_id.in_(user_ids),
            ShortLeave.status == "approved", ShortLeave.date >= start, ShortLeave.date <= end,
        )
    ).all():
        side = "short_late" if short.kind == "late_arrival" else "short_early"
        out.setdefault((short.user_id, short.date), set()).add(f"{side}:{short.minutes}")
    for app in rows:
        session = (app.half_day_session or "first_half") if app.is_half_day else "full"
        day = max(app.start_date, start)
        last = min(app.end_date, end)
        while day <= last:
            out.setdefault((app.user_id, day), set()).add(session)
            day += timedelta(days=1)
    return out


class ShiftResolver:
    """Answers "which shift was this person on that day" without a query per day.

    The effective-dated table is the right shape for the question and the wrong
    shape for asking it thirty times per employee, so the assignments and shifts
    are loaded once and the range scan happens in Python. Same reasoning as
    ``services/hierarchy.py`` traversing the reporting tree in memory: one
    organisation's rota is hundreds of rows, not millions.
    """

    def __init__(self, db: Session, org_id: uuid.UUID, user_ids: list[uuid.UUID]) -> None:
        self._shifts = {
            shift.id: shift
            for shift in db.scalars(select(Shift).where(Shift.org_id == org_id)).all()
        }
        self._by_user: dict[uuid.UUID, list[ShiftAssignment]] = {}
        if user_ids:
            rows = db.scalars(
                select(ShiftAssignment)
                .where(
                    ShiftAssignment.org_id == org_id,
                    ShiftAssignment.user_id.in_(user_ids),
                )
                .order_by(ShiftAssignment.effective_from.desc())
            ).all()
            for row in rows:
                self._by_user.setdefault(row.user_id, []).append(row)

    def shift_for(self, user_id: uuid.UUID, day: date) -> Shift | None:
        for assignment in self._by_user.get(user_id, []):
            if assignment.effective_from <= day and (
                assignment.effective_to is None or assignment.effective_to >= day
            ):
                return self._shifts.get(assignment.shift_id)
        return None


# --------------------------------------------------------------------------- #
# The nightly status job (D-003, D-007, D-010, D-020)
# --------------------------------------------------------------------------- #


class DayContext:
    """Everything one org-day needs, fetched once instead of per employee."""

    def __init__(
        self,
        db: Session,
        org: Organization,
        day: date,
        user_ids: list[uuid.UUID] | None = None,
        shared: "DayContext | None" = None,
    ) -> None:
        """``shared``: an earlier day's context for the same people, when walking a
        range of days. Its people, schedules and shift rota do not change from day
        to day, so they are reused instead of loaded again; only that day's
        records, holidays and leave are read."""
        self.day = day
        #: The org's local today: a day before it with a check-in never closed is a missed check-out.
        self.today = local_day(org)
        if shared is not None:
            users = shared.users
        else:
            stmt = select(User).where(User.org_id == org.id, User.is_active.is_(True))
            if user_ids is not None:
                stmt = stmt.where(User.id.in_(user_ids))
            users = list(db.scalars(stmt).all())
        self.users = users
        user_ids = [u.id for u in users]

        self.records = {
            record.user_id: record
            for record in db.scalars(
                select(AttendanceRecord).where(
                    AttendanceRecord.org_id == org.id, AttendanceRecord.date == day
                )
            ).all()
        }

        holidays = list(
            db.scalars(
                select(Holiday).where(
                    Holiday.org_id == org.id,
                    Holiday.holiday_date == day,
                    Holiday.is_active.is_(True),
                )
            ).all()
        )
        self.company_holiday = any(not h.is_optional for h in holidays)
        optional_ids = [h.id for h in holidays if h.is_optional]
        self.opted_in: set[uuid.UUID] = set()
        if optional_ids and user_ids:
            self.opted_in = {
                row[0]
                for row in db.execute(
                    select(OptionalHolidayOptIn.user_id).where(
                        OptionalHolidayOptIn.org_id == org.id,
                        OptionalHolidayOptIn.holiday_id.in_(optional_ids),
                        OptionalHolidayOptIn.user_id.in_(user_ids),
                    )
                )
            }

        self.leave: dict[uuid.UUID, LeaveApplication] = {}
        if user_ids:
            for application in db.scalars(
                select(LeaveApplication).where(
                    LeaveApplication.org_id == org.id,
                    LeaveApplication.user_id.in_(user_ids),
                    LeaveApplication.start_date <= day,
                    LeaveApplication.end_date >= day,
                    LeaveApplication.status == LeaveStatus.APPROVED.value,
                )
            ).all():
                self.leave[application.user_id] = application

        if shared is not None:
            self.schedules = shared.schedules
            self.default_schedule = shared.default_schedule
            self.shifts = shared.shifts
            return
        self.schedules = {
            schedule.id: schedule
            for schedule in db.scalars(
                select(WorkSchedule).where(WorkSchedule.org_id == org.id)
            ).all()
        }
        self.default_schedule = next(
            (s for s in self.schedules.values() if s.is_default), None
        )
        self.shifts = ShiftResolver(db, org.id, user_ids)

    def schedule_for(self, user: User) -> WorkSchedule | None:
        if user.schedule_id and user.schedule_id in self.schedules:
            return self.schedules[user.schedule_id]
        return self.default_schedule

    def is_weekly_off(self, user: User) -> bool:
        # A shift with its own week-off pattern decides first; without one, the work
        # schedule's weekly off applies as before.
        shift = self.shifts.shift_for(user.id, self.day)
        if shift is not None:
            own = shift.is_off_on(self.day)
            if own is not None:
                return own
        schedule = self.schedule_for(user)
        if schedule is None:
            # No schedule anywhere in the org is a real state for a tenant that
            # never configured one. Saturday and Sunday off is the assumption
            # that is wrong least often, and it is strictly better than marking
            # every weekend absent for the whole company.
            return self.day.weekday() >= 5
        return not schedule.works_on(self.day.weekday())

    def is_holiday(self, user: User) -> bool:
        return self.company_holiday or user.id in self.opted_in


def is_night(shift: Shift | None) -> bool:
    """A shift that runs past midnight, so its check-out lands on the next date."""
    return shift is not None and (shift.is_night_shift or shift.end_time <= shift.start_time)


#: With no shift: a closed day with less work than this is absent, not a half day (a
#: check-in followed straight by a check-out is not a day worked), and this much or more
#: is present. A shift sets its own half-day and full-day hours instead.
ABSENT_BELOW_MINUTES = 30
NO_SHIFT_FULL_DAY_MINUTES = 240


def classify(context: DayContext, user: User, record: AttendanceRecord | None) -> str:
    """The day-status precedence, and the only place it is decided.

    Public, not private, because regularization approval must classify a day
    it has just corrected and has to get the same answer as the nightly job —
    holiday and weekly-off outranking a worked day, in the same order. A
    second classifier in that module would drift the first time either side
    changed, and the failure would be a regularised Sunday quietly reading
    ``present``.
    """
    """The stored six-value day classification, in a fixed precedence.

    Order, and why it is this order:

    1. **Holiday** and 2. **weekly off** outrank a punch. Somebody who came in on
       a public holiday did work — and ``worked_minutes`` still says so — but the
       day is not a working day, and payroll counts working days. Keeping the
       calendar classification is also what makes Phase 4's comp-off credit
       expressible at all: "status is holiday or weekly_off *and*
       worked_minutes > 0" is the whole rule, and it is unavailable if a punch
       has already rewritten the day to ``present``.
    3. **Approved full-day leave** outranks a punch for the same reason: the
       leave ledger has already been debited for that day, and a stray punch
       must not silently make the day both taken and worked.
    4. **The punches themselves**, judged against the shift's hours: full-day hours
       or more is present, half-day hours or more is a half day, less is absent.
    5. **Approved half-day leave with no punch at all** — half the day is
       accounted for and the other half was not worked.
    6. **Absent**, which is what is left.
    """
    if context.is_holiday(user):
        return AttendanceStatus.HOLIDAY.value
    if context.is_weekly_off(user):
        return AttendanceStatus.WEEKLY_OFF.value

    application = context.leave.get(user.id)
    if application is not None and not application.is_half_day:
        return AttendanceStatus.ON_LEAVE.value

    if record is not None and record.check_in_at is not None:
        shift = context.shifts.shift_for(user.id, context.day)
        if record.check_out_at is None:
            # Still open today (or a night shift that may yet be closed): present.
            # A past day never checked out is a missed check-out and reads Half day;
            # regularisation is how it is corrected, and payroll still applies
            # "Missing check-out counts as" to it.
            if context.day < context.today and not is_night(shift):
                return AttendanceStatus.HALF_DAY.value
            return AttendanceStatus.PRESENT.value
        if shift is not None:
            half = shift.half_day_threshold_minutes
            full = max(shift.full_day_minutes, half)
        else:
            half, full = ABSENT_BELOW_MINUTES, NO_SHIFT_FULL_DAY_MINUTES
        worked = worked_minutes_between(record.check_in_at, record.check_out_at)
        if worked >= full:
            return AttendanceStatus.PRESENT.value
        if worked < half:
            # Less than the half-day hours (a check-in followed straight by a check-out
            # included): absent, unless an approved half-day leave covers half of it.
            if application is not None and application.is_half_day:
                return AttendanceStatus.HALF_DAY.value
            return AttendanceStatus.ABSENT.value
        return AttendanceStatus.HALF_DAY.value

    if application is not None and application.is_half_day:
        return AttendanceStatus.HALF_DAY.value

    return AttendanceStatus.ABSENT.value


def stamp_org_day(
    db: Session,
    org: Organization,
    day: date,
    user_ids: list[uuid.UUID] | None = None,
    only_existing: bool = False,
) -> dict:
    """Write the stored ``status`` for every active employee for one local date.

    ``user_ids`` and ``only_existing`` exist for the re-trigger paths, not for the
    nightly run, which passes neither. ``only_existing`` re-derives rows that are
    already there without creating any: a corrected rota must not, as a side
    effect, backfill an ``absent`` row for every employee for every day since the
    company installed the product — days the nightly job had not reached yet and
    that nobody asked to have decided.

    **D-007 is enforced here and nowhere else matters.** A row whose
    ``check_in_source`` or ``check_out_source`` is ``regularized`` is skipped
    entirely — not merely left at its current status, but not written to at all,
    including ``worked_minutes``. An approved regularisation is a human decision
    about that day, and a derived job that can overwrite one produces exactly the
    failure the regularisation flow exists to prevent: an unattributable
    attendance edit. Same rule ``services/attribution.py`` applies to manually
    attributed segments.

    **D-020**: every row created here states its ``status`` explicitly. The
    column's ``present`` default is correct on the punch path and a trap on this
    one — a created-then-defaulted row would be a fabricated attendance record
    for somebody who never came in.
    """
    context = DayContext(db, org, day, user_ids)
    result = {"created": 0, "updated": 0, "unchanged": 0, "skipped_regularized": 0}

    for user in context.users:
        # Somebody who had not joined yet was not absent. Without this the job
        # back-fills an absence for every day since the epoch the first time it
        # runs over a historical range.
        if user.joined_on and day < user.joined_on:
            continue

        record = context.records.get(user.id)
        if record is not None and PunchSource.REGULARIZED.value in (
            record.check_in_source,
            record.check_out_source,
        ):
            result["skipped_regularized"] += 1
            continue

        new_status = classify(context, user, record)
        worked = (
            worked_minutes_between(record.check_in_at, record.check_out_at)
            if record is not None
            else 0
        )

        if record is None:
            if only_existing:
                continue
            db.add(
                AttendanceRecord(
                    org_id=org.id,
                    user_id=user.id,
                    date=day,
                    status=new_status,  # D-020: explicit, never the default.
                    worked_minutes=0,
                )
            )
            result["created"] += 1
            continue

        if record.status == new_status and record.worked_minutes == worked:
            result["unchanged"] += 1
            continue
        record.status = new_status
        record.worked_minutes = worked
        result["updated"] += 1

    db.flush()
    return result


def restamp_range(
    db: Session,
    org: Organization,
    start: date,
    end: date,
    user_ids: list[uuid.UUID] | None = None,
    only_existing: bool = False,
) -> dict:
    """Re-run the nightly classification over a past range. See D-010.

    ``user_ids`` narrows it to the people a rota edit actually affected;
    ``None`` means the whole organisation. The range is capped at
    :data:`MAX_RESTAMP_DAYS` so a mistyped ``effective_from`` cannot turn one
    admin click into a decade of writes inside a request.
    """
    totals = {"days": 0, "created": 0, "updated": 0, "unchanged": 0, "skipped_regularized": 0}
    if end < start:
        return totals
    if (end - start).days + 1 > MAX_RESTAMP_DAYS:
        start = end - timedelta(days=MAX_RESTAMP_DAYS - 1)

    day = start
    while day <= end:
        outcome = stamp_org_day(db, org, day, user_ids, only_existing)
        totals["days"] += 1
        for key in ("created", "updated", "unchanged", "skipped_regularized"):
            totals[key] += outcome[key]
        day += timedelta(days=1)
    return totals


def stamp_statuses_for_local_hour(now: datetime | None = None) -> dict:
    """The nightly ``attendance_status`` job. Wakes hourly; acts on org-local time.

    **D-003, and this docstring is where the spec (§8) asks the choice to be
    recorded.** Two approaches were offered: (a) run hourly and act only on
    organisations whose *local* time is currently in the target window, or (b)
    run once at a fixed UTC hour and accept that attendance finalises at a
    different local hour for every tenant. **(a) is implemented.**

    Why: ``organizations.timezone`` already exists, so selecting the orgs whose
    local hour matches ``ATTENDANCE_STATUS_JOB_HOUR_LOCAL`` costs one comparison
    per org — the job is barely longer than the fixed-UTC version. What it buys
    is that a day is finalised after it has actually ended everywhere the company
    is. Under (b), a UTC-midnight run stamps an ``absent`` for an IST tenant at
    05:30 local — half an hour before the employee it just marked absent walks
    in — and every one of those rows is wrong until somebody regularises it.

    The job therefore stamps the *previous* local day, and is idempotent: a
    re-run over a day it already stamped rewrites the same values, skips
    regularised rows (D-007), and reports them separately so a re-run that starts
    skipping thousands of rows is visible rather than silent.

    Registered by the lead in ``app/scheduler.py`` — this module deliberately
    does not import the scheduler, so the job body stays callable from a test,
    from ``--once``, and from a shell without a running loop.
    """
    moment = as_utc(now) or datetime.now(timezone.utc)
    target_hour = app_settings.attendance_status_job_hour_local
    totals = {
        "orgs_considered": 0,
        "orgs_stamped": 0,
        "created": 0,
        "updated": 0,
        "unchanged": 0,
        "skipped_regularized": 0,
    }

    with SessionLocal() as db:
        for org in db.scalars(select(Organization)).all():
            totals["orgs_considered"] += 1
            local_now = moment.astimezone(tz_for(org.timezone))
            if local_now.hour != target_hour:
                continue

            day = local_now.date() - timedelta(days=1)
            try:
                outcome = stamp_org_day(db, org, day)
                db.commit()
            except Exception:
                # One tenant's bad data must not stop the other tenants' days
                # being finalised — the same isolation the scheduler already
                # gives the two existing jobs.
                db.rollback()
                log.exception("attendance status stamp failed for org %s on %s", org.id, day)
                continue

            totals["orgs_stamped"] += 1
            for key in ("created", "updated", "unchanged", "skipped_regularized"):
                totals[key] += outcome[key]

    return totals
