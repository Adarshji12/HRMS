"""Dispatch Master → Stock: fresh spares sent out, kept as a register of their own.

Stock entries and Dispatch Detail entries share this table (``kind``). A dispatch
is taken from one Stock entry (``stock_id``); a Stock entry's available quantity is
what was received, less what was dispatched from it, plus what came back from the
TRC repaired or replaced. Nothing here touches the ERP's items or stock ledger. Ageing is not stored: it is the days since dispatch while the spare
has not been returned, worked out when the list is read.
"""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal

from fastapi import Request
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import User
from app.models.erp import ErpCounter, ErpSpareDispatch, ErpSpareReturn, ErpTrcReceipt
from app.schemas import erp as S
from app.services.erp.common import ErpError, fiscal_year, get_owned, get_settings, record_audit, require_menu_or, row_dict

#: Dispatch Detail's D.C numbers: SDC/26-27/0001. Not "DC", which the ERP's sales
#: dispatch challans already count in, so the two never look alike.
DC_SERIES = "SDC"

#: The format until the company sets its own in Dispatch Settings: SDC/26-27/0001.
DC_DEFAULT = {"prefix": "SDC", "separator": "/", "year": "short", "digits": 4}


#: Return Detail's Pick Up Challan numbers: PC/26-27/0001. Their format sits in the same settings
#: JSON as the D.C format, under "pc", so no new column is needed.
PC_SERIES = "SPC"
PC_DEFAULT = {"prefix": "PC", "separator": "/", "year": "short", "digits": 4}
_SERIES = {"dc": (DC_SERIES, DC_DEFAULT), "pc": (PC_SERIES, PC_DEFAULT)}


def dc_format(db: Session, org_id: uuid.UUID, kind: str = "dc") -> dict:
    stored = get_settings(db, org_id).dc_format or {}
    saved = (stored.get("pc") or {}) if kind == "pc" else stored
    default = _SERIES[kind][1]
    return {**default, **{k: v for k, v in saved.items() if k in default}}


def _dc_period(fmt: dict, on: date) -> str:
    """The counter restarts each April while the year is in the number; without it, it never restarts.
    The counter itself is always the "SDC" one, so changing the prefix or separator does not restart it."""
    return "" if fmt["year"] == "none" else fiscal_year(on)


def _dc_compose(fmt: dict, on: date, n: int) -> str:
    start = on.year if on.month >= 4 else on.year - 1
    year = {"short": fiscal_year(on), "long": f"{start}-{(start + 1) % 100:02d}"}.get(fmt["year"], "")
    parts = [fmt["prefix"], year, str(n).zfill(int(fmt["digits"]))]
    return fmt["separator"].join(p for p in parts if p)


def _dc_counter(db: Session, org_id: uuid.UUID, period: str, kind: str = "dc") -> ErpCounter | None:
    return db.scalar(select(ErpCounter).where(
        ErpCounter.org_id == org_id, ErpCounter.series == _SERIES[kind][0], ErpCounter.period == period))


def _peek_dc(db: Session, org_id: uuid.UUID, on: date, kind: str = "dc") -> str:
    fmt = dc_format(db, org_id, kind)
    row = _dc_counter(db, org_id, _dc_period(fmt, on), kind)
    return _dc_compose(fmt, on, (row.last_number if row else 0) + 1)


def _take_dc(db: Session, org_id: uuid.UUID, on: date, kind: str = "dc") -> str:
    fmt = dc_format(db, org_id, kind)
    period = _dc_period(fmt, on)
    row = _dc_counter(db, org_id, period, kind)
    if row is None:
        row = ErpCounter(org_id=org_id, series=_SERIES[kind][0], period=period, last_number=0)
        db.add(row)
    row.last_number += 1
    db.flush()
    return _dc_compose(fmt, on, row.last_number)


def take_pickup_challan(db: Session, org_id: uuid.UUID, on: date) -> str:
    """The next Pick Up Challan number for a new Return Detail entry."""
    return _take_dc(db, org_id, on, "pc")


def peek_pickup_challan(db: Session, viewer: User, on: date | None = None) -> dict:
    """The Pick Up Challan number the next return will get, shown on the empty popup. Not reserved."""
    return {"number": _peek_dc(db, viewer.org_id, on or date.today(), "pc")}


def peek_dc_number(db: Session, viewer: User, on: date | None = None) -> dict:
    """The D.C number the next Dispatch Detail entry will get, shown on the empty popup. Not reserved."""
    return {"number": _peek_dc(db, viewer.org_id, on or date.today())}


def _dc_settings_out(db: Session, org_id: uuid.UUID, kind: str = "dc") -> dict:
    today = date.today()
    fmt = dc_format(db, org_id, kind)
    row = _dc_counter(db, org_id, _dc_period(fmt, today), kind)
    nxt = (row.last_number if row else 0) + 1
    return {**fmt, "next_number": nxt, "preview": _dc_compose(fmt, today, nxt)}


def get_dc_settings(db: Session, viewer: User, kind: str = "dc") -> dict:
    """Dispatch Settings → DC (or Pick Up Challan) number format, with the number the next entry will get."""
    return _dc_settings_out(db, viewer.org_id, kind)


def save_dc_settings(db: Session, viewer: User, payload: S.DcFormatIn, request: Request | None = None,
                     kind: str = "dc") -> dict:
    """Changes how new D.C (or Pick Up Challan) numbers look. Numbers already given out are kept as they are."""
    require_menu_or(viewer, "can_manage_erp_masters")
    settings = get_settings(db, viewer.org_id)
    fmt = {"prefix": payload.prefix.strip().upper(), "separator": payload.separator,
           "year": payload.year, "digits": payload.digits}
    stored = dict(settings.dc_format or {})
    if kind == "pc":
        stored["pc"] = fmt
    else:
        stored = {**fmt, **({"pc": stored["pc"]} if "pc" in stored else {})}
    settings.dc_format = stored
    if payload.next_number is not None:
        period = _dc_period(fmt, date.today())
        row = _dc_counter(db, viewer.org_id, period, kind)
        current = row.last_number if row else 0
        if payload.next_number <= current:
            raise ErpError("next_only_forward",
                           f"The next number can only move forward — {current} is already used, so it must be {current + 1} or more.", 422)
        if row is None:
            row = ErpCounter(org_id=viewer.org_id, series=_SERIES[kind][0], period=period, last_number=0)
            db.add(row)
        row.last_number = payload.next_number - 1
    db.flush()
    record_audit(db, viewer, f"dispatch.{kind}_format.saved", settings, request=request, detail=fmt)
    db.commit()
    return _dc_settings_out(db, viewer.org_id, kind)


def _ageing(row: ErpSpareDispatch, today: date, returned: bool = False) -> int | None:
    if row.dispatch_date is None or returned or row.delivery_status == "returned":
        return None
    return max((today - row.dispatch_date).days, 0)


#: TRC receipts that put a spare back into stock.
#: Receive from TRC results that put the spare back into its Stock entry. Component Level OK is a repair
#: done at component level; Part Pending and Not Repairable (scrap) do not come back into stock.
BACK_IN_STOCK = ("repaired", "component_level_ok", "replaced")
#: Results that count as one repair of the spare.
REPAIRS = ("repaired", "component_level_ok")
ZERO = Decimal("0")


def _moves(db: Session, org_id: uuid.UUID, stock_ids: list[uuid.UUID] | None = None) -> tuple[dict, dict]:
    """Per Stock entry: the quantity dispatched from it, and the quantity received back from the TRC."""
    out_q = (select(ErpSpareDispatch.stock_id, func.coalesce(func.sum(ErpSpareDispatch.qty), 0))
             .where(ErpSpareDispatch.org_id == org_id, ErpSpareDispatch.kind == "dispatch",
                    ErpSpareDispatch.stock_id.is_not(None)))
    in_q = (select(ErpTrcReceipt.stock_id, func.coalesce(func.sum(ErpTrcReceipt.qty), 0))
            .where(ErpTrcReceipt.org_id == org_id, ErpTrcReceipt.stock_id.is_not(None),
                   ErpTrcReceipt.repair_status.in_(BACK_IN_STOCK)))
    if stock_ids is not None:
        out_q = out_q.where(ErpSpareDispatch.stock_id.in_(stock_ids))
        in_q = in_q.where(ErpTrcReceipt.stock_id.in_(stock_ids))
    sent = {k: Decimal(str(v)) for k, v in db.execute(out_q.group_by(ErpSpareDispatch.stock_id))}
    back = {k: Decimal(str(v)) for k, v in db.execute(in_q.group_by(ErpTrcReceipt.stock_id))}
    return sent, back


def _repairs(db: Session, org_id: uuid.UUID, stock_ids: list[uuid.UUID] | None = None) -> dict:
    """Per Stock entry: how many times a spare of it has come back from the TRC repaired."""
    q = (select(ErpTrcReceipt.stock_id, func.count(ErpTrcReceipt.id))
         .where(ErpTrcReceipt.org_id == org_id, ErpTrcReceipt.stock_id.is_not(None), ErpTrcReceipt.repair_status.in_(REPAIRS)))
    if stock_ids is not None:
        q = q.where(ErpTrcReceipt.stock_id.in_(stock_ids))
    return {k: int(v) for k, v in db.execute(q.group_by(ErpTrcReceipt.stock_id))}


def available(db: Session, stock: ErpSpareDispatch) -> Decimal:
    """Received − dispatched + back from the TRC."""
    sent, back = _moves(db, stock.org_id, [stock.id])
    return (stock.qty or ZERO) - sent.get(stock.id, ZERO) + back.get(stock.id, ZERO)


def _returned_keys(db: Session, org_id: uuid.UUID) -> set[tuple[str, str]]:
    """The RMA Nos and Incident IDs that have a Return Detail entry, as ("rma"|"incident", value)."""
    keys: set[tuple[str, str]] = set()
    for rma, incident in db.execute(select(ErpSpareReturn.rma_no, ErpSpareReturn.incident_id)
                                    .where(ErpSpareReturn.org_id == org_id)):
        if rma and rma.strip():
            keys.add(("rma", rma.strip().lower()))
        if incident and incident.strip():
            keys.add(("incident", incident.strip().lower()))
    return keys


def _is_returned(row: ErpSpareDispatch, keys: set[tuple[str, str]] | None) -> bool:
    """A dispatch is returned once a Return Detail entry names its RMA No or Incident ID."""
    if row.kind != "dispatch" or not keys:
        return False
    return (bool(row.rma_no and ("rma", row.rma_no.strip().lower()) in keys)
            or bool(row.incident_id and ("incident", row.incident_id.strip().lower()) in keys))


def _out(row: ErpSpareDispatch, today: date | None = None, moves: tuple[dict, dict] | None = None,
         returned_keys: set[tuple[str, str]] | None = None, repairs: dict | None = None) -> dict:
    out = row_dict(row)
    returned = _is_returned(row, returned_keys)
    # Worked out, not stored: the saved Delivery Status is left as it is.
    out["returned"] = returned
    out["ageing_days"] = _ageing(row, today or date.today(), returned)
    if row.kind == "stock" and moves is not None:
        sent, back = moves
        d, b = sent.get(row.id, ZERO), back.get(row.id, ZERO)
        out["dispatched_qty"] = str(d)
        out["returned_qty"] = str(b)
        out["available_qty"] = str((row.qty or ZERO) - d + b)
    if row.kind == "stock":
        # Repaired before it came in (as entered), plus every time it has come back from the TRC repaired.
        trc = (repairs or {}).get(row.id, 0)
        out["trc_repairs"] = trc
        out["repaired_times"] = (row.repair_count or 0) + trc
    return out


def list_spare_dispatches(db: Session, viewer: User, kind: str | None = None) -> list[dict]:
    query = select(ErpSpareDispatch).where(ErpSpareDispatch.org_id == viewer.org_id)
    if kind:
        query = query.where(ErpSpareDispatch.kind == kind)
    rows = db.scalars(
        query
        .order_by(ErpSpareDispatch.created_at.desc())
    )
    today = date.today()
    moves = _moves(db, viewer.org_id)
    returned_keys = _returned_keys(db, viewer.org_id)
    repairs = _repairs(db, viewer.org_id)
    return [_out(r, today, moves, returned_keys, repairs) for r in rows]


def save_spare_dispatch(
    db: Session, viewer: User, payload: S.SpareDispatchIn, row_id: uuid.UUID | None = None, request: Request | None = None,
) -> dict:
    require_menu_or(viewer, "can_manage_erp_masters")
    row = (get_owned(db, ErpSpareDispatch, viewer.org_id, row_id, "spare dispatch")
           if row_id else ErpSpareDispatch(org_id=viewer.org_id, created_by=viewer.id))
    data = payload.model_dump()
    is_dispatch = row.kind == "dispatch" or data.get("kind") == "dispatch"
    if is_dispatch:
        _check_stock(db, viewer, row, payload, editing=row_id is not None)
    else:
        data["stock_id"] = None
        if row_id is not None:
            # A stock entry cannot drop below what has already gone out of it.
            sent, back = _moves(db, viewer.org_id, [row.id])
            used = sent.get(row.id, ZERO) - back.get(row.id, ZERO)
            if (payload.qty or ZERO) < used:
                raise ErpError("qty_below_dispatched",
                               f"{used.normalize():f} of this spare is already dispatched — the quantity cannot be less.", 409)
        if (payload.serial_number or "").strip():
            # The same rule as New stock: a serial is unique within its category, and needs one.
            if not (payload.category or "").strip():
                raise ErpError("category_required", f"Choose the Category for serial number {payload.serial_number.strip()}.")
            taken = _serial_taken(db, viewer.org_id, {_key(payload.category, payload.serial_number)}, skip=row_id)
            if taken is not None:
                raise ErpError("duplicate_serial", _taken_msg(taken), 409)
    if is_dispatch:
        # Dispatch Detail: the D.C number is the system's, never typed. A new entry takes
        # the next one in the series; an edit keeps the number it already has.
        data.pop("dc_number", None)
        data["category"] = None  # a Stock entry's own
        if not row.dc_number:
            row.dc_number = _take_dc(db, viewer.org_id, payload.entry_date or date.today())
    elif data.get("dc_number"):
        clash = db.scalar(select(ErpSpareDispatch.id).where(
            ErpSpareDispatch.org_id == viewer.org_id, ErpSpareDispatch.dc_number == data["dc_number"].strip(),
            *([ErpSpareDispatch.id != row_id] if row_id else [])))
        if clash is not None:
            raise ErpError("duplicate_dc", f"D.C number {data['dc_number'].strip()} is already used.", 409)
    _condition(data)
    for field, value in data.items():
        setattr(row, field, value.strip() if isinstance(value, str) else value)
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise ErpError("duplicate_dc", "That D.C number is already used — save again for the next one.", 409) from None
    copies = _split_units(db, row) if is_dispatch and row_id is None else []
    record_audit(db, viewer, "spare_dispatch.saved", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number, "units": 1 + len(copies)})
    db.commit()
    db.refresh(row)
    return _out(row, moves=_moves(db, viewer.org_id, [row.id]), returned_keys=_returned_keys(db, viewer.org_id),
                repairs=_repairs(db, viewer.org_id, [row.id]))


def _condition(data: dict) -> None:
    """Fresh carries no repairs; a repaired spare has been repaired at least once."""
    if data.get("stock_condition") == "repaired":
        data["repair_count"] = max(1, int(data.get("repair_count") or 0))
    else:
        data["stock_condition"], data["repair_count"] = "fresh", 0
    # Category is a Stock entry's own; a blank one is no category.
    data["category"] = (data.get("category") or "").strip() or None


def _key(category: str | None, serial: str | None) -> tuple[str, str]:
    """A serial number is unique within its category (no category is a group of its own)."""
    return ((category or "").strip().lower(), (serial or "").strip().lower())


def _serial_taken(db: Session, org_id: uuid.UUID, keys: set[tuple[str, str]],
                  skip: uuid.UUID | None = None) -> ErpSpareDispatch | None:
    """A Stock entry that already has one of these (category, serial) pairs."""
    serials = list({s for _, s in keys if s})
    if not serials:
        return None
    rows = db.scalars(select(ErpSpareDispatch).where(
        ErpSpareDispatch.org_id == org_id, ErpSpareDispatch.kind == "stock",
        func.lower(func.trim(ErpSpareDispatch.serial_number)).in_(serials),
        *([ErpSpareDispatch.id != skip] if skip else [])))
    return next((r for r in rows if _key(r.category, r.serial_number) in keys), None)


def _taken_msg(row: ErpSpareDispatch) -> str:
    where = f"under {row.category}" if row.category else "without a category"
    return f"Serial number {row.serial_number} is already in stock {where}."


def save_stock_lines(db: Session, viewer: User, payload: S.SpareStockBulkIn, request: Request | None = None) -> list[dict]:
    """New stock as a table: every line becomes its own Stock entry, all saved together or none.

    Lines left fully empty are skipped. A serial number names one unit within its category: a line with one
    needs a category, and the same category and serial may appear once across the lines and not already be in Stock."""
    require_menu_or(viewer, "can_manage_erp_masters")
    keep = ("spare_code", "spare_name", "part_number", "serial_number", "qty", "rate", "spare_description", "remarks")
    lines = [l for l in payload.lines if any(
        (getattr(l, k).strip() if isinstance(getattr(l, k), str) else getattr(l, k)) for k in keep)]
    if not lines:
        raise ErpError("no_lines", "Add at least one spare.")
    seen: dict[tuple[str, str], int] = {}
    for n, line in enumerate(lines, start=1):
        if not ((line.spare_name or "").strip() or (line.spare_code or "").strip()):
            raise ErpError("spare_required", f"Line {n}: enter the Spare Code or Spare Name.")
        if not (line.qty and line.qty > 0):
            raise ErpError("qty_required", f"Line {n}: enter a Qty of 1 or more.")
        if (line.serial_number or "").strip():
            if not (line.category or "").strip():
                raise ErpError("category_required", f"Line {n}: choose the Category for serial number {line.serial_number.strip()}.")
            key = _key(line.category, line.serial_number)
            if key in seen:
                raise ErpError("duplicate_serial",
                               f"Serial number {line.serial_number.strip()} under {line.category.strip()} is on line {seen[key]} and line {n}.", 409)
            seen[key] = n
    taken = _serial_taken(db, viewer.org_id, set(seen))
    if taken is not None:
        raise ErpError("duplicate_serial", _taken_msg(taken), 409)
    rows = []
    for line in lines:
        data = line.model_dump()
        data.update(kind="stock", stock_id=None, dc_number=None)
        _condition(data)
        row = ErpSpareDispatch(org_id=viewer.org_id, created_by=viewer.id,
                               **{k: (v.strip() or None) if isinstance(v, str) else v for k, v in data.items()})
        db.add(row)
        rows.append(row)
    db.flush()
    for row in rows:
        record_audit(db, viewer, "spare_dispatch.saved", row, request=request,
                     detail={"spare_name": row.spare_name, "serial_number": row.serial_number, "units": str(row.qty)})
    db.commit()
    moves = _moves(db, viewer.org_id, [r.id for r in rows])
    keys = _returned_keys(db, viewer.org_id)
    return [_out(r, moves=moves, returned_keys=keys) for r in rows]


def save_dispatch_lines(db: Session, viewer: User, payload: S.SpareStockBulkIn, request: Request | None = None) -> list[dict]:
    """New dispatch as a table: one challan, several spares, each taken from its Stock entry.

    Every line gets the same D.C number. The quantity asked of one Stock entry across all lines must fit what it has
    available. Each line of N units is then split into N rows of one, as a single dispatch is. All saved, or none."""
    require_menu_or(viewer, "can_manage_erp_masters")
    lines = [l for l in payload.lines if l.stock_id is not None or (l.qty or ZERO) > 0
             or (l.spare_code or "").strip() or (l.serial_number or "").strip()]
    if not lines:
        raise ErpError("no_lines", "Add at least one spare.")
    wanted: dict[uuid.UUID, Decimal] = {}
    stocks: dict[uuid.UUID, ErpSpareDispatch] = {}
    for n, line in enumerate(lines, start=1):
        if line.stock_id is None:
            raise ErpError("stock_required", f"Line {n}: pick the spare from stock — type its Spare Code or Serial Number.")
        if not (line.qty and line.qty > 0):
            raise ErpError("qty_required", f"Line {n}: enter the quantity to dispatch.")
        if line.stock_id not in stocks:
            stock = get_owned(db, ErpSpareDispatch, viewer.org_id, line.stock_id, "stock entry")
            if stock.kind != "stock":
                raise ErpError("stock_required", f"Line {n}: that entry is not a stock entry.")
            stocks[line.stock_id] = stock
        wanted[line.stock_id] = wanted.get(line.stock_id, ZERO) + line.qty
    for stock_id, qty in wanted.items():
        free = available(db, stocks[stock_id])
        if qty > free:
            name = f" of {stocks[stock_id].spare_name}" if stocks[stock_id].spare_name else ""
            raise ErpError("short_stock", f"Only {free.normalize():f}{name} available in stock.", 409)

    first = lines[0]
    dc = _take_dc(db, viewer.org_id, first.entry_date or date.today())
    rows: list[ErpSpareDispatch] = []
    for line in lines:
        data = line.model_dump()
        data.update(kind="dispatch", dc_number=dc)
        row = ErpSpareDispatch(org_id=viewer.org_id, created_by=viewer.id,
                               **{k: (v.strip() or None) if isinstance(v, str) else v for k, v in data.items()})
        db.add(row)
        db.flush()
        rows.append(row)
        rows.extend(_split_units(db, row))
    for row in rows:
        record_audit(db, viewer, "spare_dispatch.saved", row, request=request,
                     detail={"spare_name": row.spare_name, "serial_number": row.serial_number, "dc_number": dc})
    db.commit()
    keys = _returned_keys(db, viewer.org_id)
    return [_out(r, returned_keys=keys) for r in rows]


def save_dispatch_group(db: Session, viewer: User, payload: S.DispatchGroupIn, request: Request | None = None) -> list[dict]:
    """Edit dispatch: all the lines of one D.C Number, saved together.

    A line with an id updates that row (only the fields sent); one without is a new spare on the same D.C, split
    into units like a new dispatch; a saved row left out is deleted. Every Stock entry touched must still have
    0 or more available afterwards. All saved, or none."""
    require_menu_or(viewer, "can_manage_erp_masters")
    dc = payload.dc_number.strip()
    existing = {r.id: r for r in db.scalars(select(ErpSpareDispatch).where(
        ErpSpareDispatch.org_id == viewer.org_id, ErpSpareDispatch.kind == "dispatch", ErpSpareDispatch.dc_number == dc))}
    if not existing:
        raise ErpError("not_found", f"No dispatch with D.C number {dc}.", 404)
    lines = [l for l in payload.lines if l.id is not None or l.stock_id is not None or (l.qty or ZERO) > 0
             or (l.serial_number or "").strip()]
    if not lines:
        raise ErpError("no_lines", "Add at least one spare.")
    keep = {l.id for l in lines if l.id is not None}
    if keep - existing.keys():
        raise ErpError("not_found", "A line of this dispatch was not found — reopen it and try again.", 404)

    touched = {r.stock_id for r in existing.values() if r.stock_id}
    for row_id, row in existing.items():
        if row_id not in keep:
            record_audit(db, viewer, "spare_dispatch.deleted", row, request=request,
                         detail={"spare_name": row.spare_name, "serial_number": row.serial_number, "dc_number": dc})
            db.delete(row)
    db.flush()

    rows: list[ErpSpareDispatch] = []
    for n, line in enumerate(lines, start=1):
        row = existing.get(line.id) if line.id is not None else None
        if line.stock_id is None and not (row is not None and row.stock_id is None):
            raise ErpError("stock_required", f"Line {n}: pick the spare from stock — type its Serial Number or select the Spare Name.")
        if line.stock_id is not None:
            stock = get_owned(db, ErpSpareDispatch, viewer.org_id, line.stock_id, "stock entry")
            if stock.kind != "stock":
                raise ErpError("stock_required", f"Line {n}: that entry is not a stock entry.")
            touched.add(stock.id)
        if not (line.qty and line.qty > 0):
            raise ErpError("qty_required", f"Line {n}: enter the quantity to dispatch.")
        data = line.model_dump(exclude={"id"}, exclude_unset=row is not None)
        data.update(kind="dispatch", dc_number=dc, category=None)
        if row is None:
            _condition(data)
            row = ErpSpareDispatch(org_id=viewer.org_id, created_by=viewer.id)
            db.add(row)
        for field, value in data.items():
            setattr(row, field, (value.strip() or None) if isinstance(value, str) else value)
        db.flush()
        rows.append(row)
        if line.id is None:
            rows.extend(_split_units(db, row))

    for stock_id in touched:
        stock = db.get(ErpSpareDispatch, stock_id)
        if stock is not None and available(db, stock) < 0:
            name = f" of {stock.spare_name}" if stock.spare_name else ""
            free = available(db, stock) + sum((r.qty or ZERO) for r in rows if r.stock_id == stock_id)
            db.rollback()
            raise ErpError("short_stock", f"Only {max(free, ZERO).normalize():f}{name} available in stock.", 409)
    for row in rows:
        record_audit(db, viewer, "spare_dispatch.saved", row, request=request,
                     detail={"spare_name": row.spare_name, "serial_number": row.serial_number, "dc_number": dc})
    db.commit()
    keys = _returned_keys(db, viewer.org_id)
    return [_out(r, returned_keys=keys) for r in rows]


def _split_units(db: Session, row: ErpSpareDispatch) -> list[ErpSpareDispatch]:
    """A new dispatch of N whole units becomes N rows of one unit each, all under the row's D.C Number.

    Each unit is then returned, sent to TRC and received back on its own. The stock check has already been made
    for all N together; a fractional quantity is left as one row."""
    qty = row.qty or ZERO
    if qty <= 1 or qty != qty.to_integral_value():
        return []
    row.qty = Decimal(1)
    skip = {"id", "created_at"}
    copies = []
    for _ in range(int(qty) - 1):
        copy = ErpSpareDispatch(**{c.key: getattr(row, c.key) for c in ErpSpareDispatch.__table__.columns if c.key not in skip})
        db.add(copy)
        copies.append(copy)
    db.flush()
    return copies


def _check_stock(db: Session, viewer: User, row: ErpSpareDispatch, payload: S.SpareDispatchIn, *, editing: bool) -> None:
    """A dispatch is taken from a Stock entry, and never more than that entry has available.
    An old dispatch saved before this rule, with no stock entry, may still be edited as it is."""
    if payload.stock_id is None:
        if editing and row.stock_id is None:
            return
        raise ErpError("stock_required", "Pick the spare from stock — type its Spare Code, Serial Number or RMA No.")
    stock = get_owned(db, ErpSpareDispatch, viewer.org_id, payload.stock_id, "stock entry")
    if stock.kind != "stock":
        raise ErpError("stock_required", "That entry is not a stock entry.")
    qty = payload.qty or ZERO
    if qty <= 0:
        raise ErpError("qty_required", "Enter the quantity to dispatch.")
    free = available(db, stock)
    if editing and row.stock_id == stock.id:
        free += row.qty or ZERO  # this dispatch's own earlier quantity is going back first
    if qty > free:
        name = f" of {stock.spare_name}" if stock.spare_name else ""
        raise ErpError("short_stock", f"Only {free.normalize():f}{name} available in stock.", 409)


def delete_spare_dispatch(db: Session, viewer: User, row_id: uuid.UUID, request: Request | None = None) -> None:
    require_menu_or(viewer, "can_manage_erp_masters")
    row = get_owned(db, ErpSpareDispatch, viewer.org_id, row_id, "spare dispatch")
    if row.kind == "stock":
        used = db.scalar(select(func.count()).select_from(ErpSpareDispatch).where(ErpSpareDispatch.stock_id == row.id))
        used += db.scalar(select(func.count()).select_from(ErpTrcReceipt).where(ErpTrcReceipt.stock_id == row.id))
        if used:
            raise ErpError("stock_in_use", "This stock entry has dispatches or TRC receipts against it — it cannot be deleted.", 409)
    record_audit(db, viewer, "spare_dispatch.deleted", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number})
    db.delete(row)
    db.commit()
