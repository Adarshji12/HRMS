"""HR settings: read-or-create, and minting employee codes from the format."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import EmployeeCategory, HrSettings, User


def get_settings(db: Session, org_id: uuid.UUID) -> HrSettings:
    """The org's HR settings, created on first read with the model defaults."""
    row = db.scalar(select(HrSettings).where(HrSettings.org_id == org_id))
    if row is None:
        row = HrSettings(org_id=org_id)
        db.add(row)
        db.flush()
    return row


def format_code(row: HrSettings, number: int) -> str:
    """``EMP-0007`` from the format and a number. A blank prefix drops the
    separator too, so the code is just ``0007``."""
    digits = str(number).zfill(row.emp_code_digits) if row.emp_code_digits > 0 else str(number)
    prefix = row.emp_code_prefix.strip()
    return f"{prefix}{row.emp_code_separator}{digits}" if prefix else digits


def _taken(db: Session, org_id: uuid.UUID, code: str) -> bool:
    return db.scalar(
        select(User.id).where(User.org_id == org_id, User.employee_code == code).limit(1)
    ) is not None


def preview_code(db: Session, org_id: uuid.UUID) -> str:
    """The code the next employee would get, skipping any already in use."""
    row = get_settings(db, org_id)
    number = row.emp_code_next
    while _taken(db, org_id, format_code(row, number)):
        number += 1
    return format_code(row, number)


def mint_code(db: Session, org_id: uuid.UUID) -> str:
    """Hand out the next free code and advance the counter, inside the
    caller's transaction. Codes typed in by hand may already occupy numbers in
    the series; those are skipped rather than duplicated."""
    row = get_settings(db, org_id)
    number = row.emp_code_next
    while _taken(db, org_id, format_code(row, number)):
        number += 1
    row.emp_code_next = number + 1
    return format_code(row, number)


def note_used(db: Session, org_id: uuid.UUID, code: str | None) -> None:
    """If a hand-entered code is exactly the next one in the series, move the
    counter past it, so the preview does not offer a code that is taken."""
    if not code:
        return
    row = get_settings(db, org_id)
    if code == format_code(row, row.emp_code_next):
        row.emp_code_next += 1


# ------------------------------------------------------- employee categories --

#: What a company starts with. Editable and extendable from HR Settings.
DEFAULT_CATEGORIES = [
    ("Project-based", "PRJ"),
    ("Non-project", "NPR"),
    ("Intern", "INT"),
    ("Full-time", "FTE"),
]


def _fmt(prefix: str, separator: str, digits: int, number: int) -> str:
    body = str(number).zfill(digits) if digits > 0 else str(number)
    prefix = prefix.strip()
    return f"{prefix}{separator}{body}" if prefix else body


def category_code(cat: EmployeeCategory, number: int) -> str:
    return _fmt(cat.prefix, cat.separator, cat.digits, number)


def list_categories(db: Session, org_id: uuid.UUID) -> list[EmployeeCategory]:
    """The org's categories, seeded with the four defaults on first read."""
    rows = list(db.scalars(
        select(EmployeeCategory).where(EmployeeCategory.org_id == org_id)
        .order_by(EmployeeCategory.sort_order, EmployeeCategory.name)
    ))
    if not rows:
        for index, (name, prefix) in enumerate(DEFAULT_CATEGORIES):
            db.add(EmployeeCategory(org_id=org_id, name=name, prefix=prefix, sort_order=index))
        db.flush()
        return list_categories(db, org_id)
    return rows


def get_category(db: Session, org_id: uuid.UUID, category_id: uuid.UUID) -> EmployeeCategory | None:
    cat = db.get(EmployeeCategory, category_id)
    return cat if cat is not None and cat.org_id == org_id else None


def preview_category_code(db: Session, cat: EmployeeCategory) -> str:
    number = cat.next_number
    while _taken(db, cat.org_id, category_code(cat, number)):
        number += 1
    return category_code(cat, number)


def mint_category_code(db: Session, cat: EmployeeCategory) -> str:
    """Next free code in this category's series; advances its counter."""
    number = cat.next_number
    while _taken(db, cat.org_id, category_code(cat, number)):
        number += 1
    cat.next_number = number + 1
    return category_code(cat, number)
