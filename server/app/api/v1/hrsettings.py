"""HR settings — ``/hr/settings``.

Readable by anyone signed in: the hire form needs the default probation and
the next employee ID, and the HR dashboard its warning windows. Writable by
administrators only.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from app.api.deps import AdminUser, CurrentUser, DbSession
from app.models import EmployeeCategory, User
from app.services import hrsettings as svc

router = APIRouter(prefix="/hr", tags=["hr-settings"])


class HrSettingsIn(BaseModel):
    emp_code_prefix: str = Field("", max_length=12)
    emp_code_separator: str = Field("", max_length=3)
    emp_code_digits: int = Field(4, ge=0, le=10)
    emp_code_next: int = Field(1, ge=1, le=10_000_000)
    default_probation_months: int = Field(6, ge=0, le=36)
    default_notice_days: int = Field(30, ge=0, le=365)
    #: 0 = never warn.
    probation_warn_days: int = Field(30, ge=0, le=365)
    document_warn_days: int = Field(60, ge=1, le=365)
    #: 0 = list no birthdays.
    birthday_lookahead_days: int = Field(30, ge=0, le=365)


class HrSettingsOut(HrSettingsIn):
    #: The code the next employee will get with this format.
    next_code: str


def _out(db, org_id) -> HrSettingsOut:
    row = svc.get_settings(db, org_id)
    return HrSettingsOut(
        emp_code_prefix=row.emp_code_prefix,
        emp_code_separator=row.emp_code_separator,
        emp_code_digits=row.emp_code_digits,
        emp_code_next=row.emp_code_next,
        default_probation_months=row.default_probation_months,
        default_notice_days=row.default_notice_days,
        probation_warn_days=row.probation_warn_days,
        document_warn_days=row.document_warn_days,
        birthday_lookahead_days=row.birthday_lookahead_days,
        next_code=svc.preview_code(db, org_id),
    )


@router.get("/settings", response_model=HrSettingsOut)
def read_settings(viewer: CurrentUser, db: DbSession) -> HrSettingsOut:
    out = _out(db, viewer.org_id)
    db.commit()  # the row may have just been created
    return out


@router.put("/settings", response_model=HrSettingsOut)
def write_settings(payload: HrSettingsIn, admin: AdminUser, db: DbSession) -> HrSettingsOut:
    row = svc.get_settings(db, admin.org_id)
    data = payload.model_dump()
    data["emp_code_prefix"] = data["emp_code_prefix"].strip().upper()
    for key, value in data.items():
        setattr(row, key, value)
    db.flush()
    out = _out(db, admin.org_id)
    db.commit()
    return out


# ------------------------------------------------------- employee categories --


class CategoryIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    prefix: str = Field("", max_length=12)
    separator: str = Field("-", max_length=3)
    digits: int = Field(4, ge=0, le=10)
    next_number: int = Field(1, ge=1, le=10_000_000)
    is_active: bool = True
    is_default: bool = False


class CategoryOut(CategoryIn):
    id: uuid.UUID
    #: The ID the next employee in this category will get.
    next_code: str
    #: How many people hold this category now.
    employees: int


def _categories_out(db, org_id) -> list[CategoryOut]:
    rows = svc.list_categories(db, org_id)
    counts = dict(db.execute(
        select(User.employee_category_id, func.count()).where(
            User.org_id == org_id, User.employee_category_id.is_not(None)
        ).group_by(User.employee_category_id)
    ).all())
    return [
        CategoryOut(
            id=c.id, name=c.name, prefix=c.prefix, separator=c.separator, digits=c.digits,
            next_number=c.next_number, is_active=c.is_active, is_default=c.is_default,
            next_code=svc.preview_category_code(db, c), employees=counts.get(c.id, 0),
        )
        for c in rows
    ]


def _apply(db, org_id, cat: EmployeeCategory, payload: CategoryIn) -> None:
    name = payload.name.strip()
    clash = db.scalar(select(EmployeeCategory.id).where(
        EmployeeCategory.org_id == org_id, func.lower(EmployeeCategory.name) == name.lower(),
        EmployeeCategory.id != cat.id,
    ))
    if clash:
        raise HTTPException(status.HTTP_409_CONFLICT, "A category with that name exists")
    cat.name = name
    cat.prefix = payload.prefix.strip().upper()
    cat.separator = payload.separator
    cat.digits = payload.digits
    cat.next_number = payload.next_number
    cat.is_active = payload.is_active
    # A switched-off category cannot be the one the form opens on.
    cat.is_default = payload.is_default and payload.is_active
    if cat.is_default:
        for other in svc.list_categories(db, org_id):
            if other.id != cat.id:
                other.is_default = False


@router.get("/employee-categories", response_model=list[CategoryOut])
def list_categories(viewer: CurrentUser, db: DbSession) -> list[CategoryOut]:
    out = _categories_out(db, viewer.org_id)
    db.commit()  # the defaults may have just been seeded
    return out


@router.post("/employee-categories", response_model=list[CategoryOut], status_code=201)
def create_category(payload: CategoryIn, admin: AdminUser, db: DbSession) -> list[CategoryOut]:
    rows = svc.list_categories(db, admin.org_id)
    cat = EmployeeCategory(org_id=admin.org_id, sort_order=max((c.sort_order for c in rows), default=-1) + 1)
    db.add(cat)
    _apply(db, admin.org_id, cat, payload)
    db.flush()
    out = _categories_out(db, admin.org_id)
    db.commit()
    return out


@router.put("/employee-categories/{category_id}", response_model=list[CategoryOut])
def update_category(category_id: uuid.UUID, payload: CategoryIn, admin: AdminUser, db: DbSession) -> list[CategoryOut]:
    cat = svc.get_category(db, admin.org_id, category_id)
    if cat is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Category not found")
    _apply(db, admin.org_id, cat, payload)
    db.flush()
    out = _categories_out(db, admin.org_id)
    db.commit()
    return out


@router.delete("/employee-categories/{category_id}", response_model=list[CategoryOut])
def delete_category(category_id: uuid.UUID, admin: AdminUser, db: DbSession) -> list[CategoryOut]:
    cat = svc.get_category(db, admin.org_id, category_id)
    if cat is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Category not found")
    held = db.scalar(select(func.count()).select_from(User).where(User.employee_category_id == cat.id))
    if held:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"{held} employee{'s' if held != 1 else ''} hold this category. Switch it off instead of deleting it.",
        )
    db.delete(cat)
    db.flush()
    out = _categories_out(db, admin.org_id)
    db.commit()
    return out
