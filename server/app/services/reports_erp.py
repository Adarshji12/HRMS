"""ERP reports: sales, purchase, stock, receivables and the voucher book.

Every builder follows the report engine's one shape (columns + rows + totals).
Money is returned in integer paise. ERP documents are org-wide; where a document
names the person who sold it (an invoice's or sales order's salesperson, a sale
bill's author) a scoped viewer only sees their own people's rows.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import User
from app.models.erp import (
    ErpInvoice,
    ErpItem,
    ErpLedger,
    ErpPurchaseOrder,
    ErpSaleBill,
    ErpSalesOrder,
    ErpStockBalance,
    ErpVendor,
    ErpVoucher,
    ErpVoucherLine,
    InvoiceKind,
    InvoiceStatus,
    StockCondition,
)
from app.services.report_builder import Column, Filters, Report

ZERO = Decimal("0")


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #


def _paise(value) -> int:
    return int(round(Decimal(value or 0) * 100))


def _label(code: str | None) -> str:
    return (code or "").replace("_", " ").title()


def _iso(d: date | None) -> str | None:
    return d.isoformat() if d else None


def _names(db: Session, org_id: uuid.UUID) -> dict[uuid.UUID, str]:
    return {r[0]: r[1] for r in db.execute(select(User.id, User.full_name).where(User.org_id == org_id))}


def _scoped(stmt, f: Filters, column):
    if f.scope is not None:
        return stmt.where(column.in_(f.scope))
    return stmt


def _sum(rows: list[dict], keys: list[str], *, skip=lambda r: False) -> dict:
    return {k: sum(r[k] or 0 for r in rows if not skip(r)) for k in keys}


def _today(f: Filters) -> date:
    try:
        return datetime.now(ZoneInfo(f.tz_name)).date()
    except Exception:  # noqa: BLE001 - an unknown zone falls back to the server's day
        return date.today()


def _cancelled(row: dict) -> bool:
    return row.get("status") == "Cancelled"


# --------------------------------------------------------------------------- #
# Sales
# --------------------------------------------------------------------------- #

_SALES_REGISTER_COLUMNS = [
    Column("number", "Number"), Column("date", "Date", "date"), Column("type", "Type"),
    Column("customer", "Customer"), Column("salesperson", "Salesperson"),
    Column("taxable", "Taxable", "money"), Column("tax", "Tax", "money"),
    Column("total", "Total", "money"), Column("status", "Status"),
]


def erp_sales_register_report(db: Session, f: Filters) -> Report:
    names = _names(db, f.org_id)
    rows: list[dict] = []

    stmt = select(ErpInvoice).where(
        ErpInvoice.org_id == f.org_id,
        ErpInvoice.invoice_date >= f.start, ErpInvoice.invoice_date <= f.end,
        ErpInvoice.status.notin_([InvoiceStatus.DRAFT.value, InvoiceStatus.SUBMITTED.value,
                                  InvoiceStatus.REJECTED.value]),
        ErpInvoice.kind != InvoiceKind.PROFORMA.value,
    )
    for inv in db.scalars(_scoped(stmt, f, ErpInvoice.salesperson_id)).all():
        sign = -1 if inv.kind == InvoiceKind.CREDIT_NOTE.value else 1
        rows.append({
            "number": inv.number or "", "date": _iso(inv.invoice_date),
            "type": "Credit Note" if sign < 0 else f"{_label(inv.kind)} Invoice",
            "customer": inv.customer_name,
            "salesperson": names.get(inv.salesperson_id, "") if inv.salesperson_id else "",
            "taxable": sign * _paise(inv.sub_total), "tax": sign * _paise(inv.tax_total),
            "total": sign * _paise(inv.grand_total), "status": _label(inv.status),
        })

    stmt = select(ErpSaleBill).where(
        ErpSaleBill.org_id == f.org_id, ErpSaleBill.doc_type.in_(["bill", "return"]),
        ErpSaleBill.bill_date >= f.start, ErpSaleBill.bill_date <= f.end,
    )
    for bill in db.scalars(_scoped(stmt, f, ErpSaleBill.created_by)).all():
        sign = -1 if bill.doc_type == "return" else 1
        rows.append({
            "number": bill.number, "date": _iso(bill.bill_date),
            "type": "Sale Return" if sign < 0 else f"Sale Bill ({_label(bill.bill_type)})",
            "customer": bill.party_name,
            "salesperson": names.get(bill.created_by, "") if bill.created_by else "",
            "taxable": sign * _paise(bill.sub_total), "tax": sign * _paise(bill.tax_total),
            "total": sign * _paise(bill.grand_total), "status": _label(bill.status),
        })

    rows.sort(key=lambda r: (r["date"] or "", r["number"]))
    return Report(
        "erp_sales_register", "Sales Register",
        "Posted invoices and sale bills dated in the range. Credit notes and sale returns "
        "are shown negative; cancelled documents are listed but left out of the totals.",
        _SALES_REGISTER_COLUMNS, rows, _sum(rows, ["taxable", "tax", "total"], skip=_cancelled),
    )


_SALES_ORDER_COLUMNS = [
    Column("number", "Number"), Column("date", "Order date", "date"), Column("customer", "Customer"),
    Column("customer_po", "Customer PO"), Column("salesperson", "Salesperson"),
    Column("required_by", "Required by", "date"), Column("taxable", "Taxable", "money"),
    Column("tax", "Tax", "money"), Column("total", "Total", "money"), Column("status", "Status"),
]


def erp_sales_orders_report(db: Session, f: Filters) -> Report:
    names = _names(db, f.org_id)
    stmt = select(ErpSalesOrder).where(
        ErpSalesOrder.org_id == f.org_id,
        ErpSalesOrder.order_date >= f.start, ErpSalesOrder.order_date <= f.end,
    ).order_by(ErpSalesOrder.order_date, ErpSalesOrder.number)
    rows = [{
        "number": so.number, "date": _iso(so.order_date), "customer": so.customer_name,
        "customer_po": so.customer_po_number or "",
        "salesperson": names.get(so.salesperson_id, "") if so.salesperson_id else "",
        "required_by": _iso(so.required_by),
        "taxable": _paise(so.sub_total), "tax": _paise(so.tax_total), "total": _paise(so.grand_total),
        "status": _label(so.status),
    } for so in db.scalars(_scoped(stmt, f, ErpSalesOrder.salesperson_id)).all()]
    return Report(
        "erp_sales_orders", "Sales Orders",
        "Sales orders booked in the range, by order date. Cancelled and rejected orders "
        "are left out of the totals.",
        _SALES_ORDER_COLUMNS, rows,
        _sum(rows, ["taxable", "tax", "total"], skip=lambda r: r["status"] in ("Cancelled", "Rejected")),
    )


# --------------------------------------------------------------------------- #
# Purchase
# --------------------------------------------------------------------------- #

_PO_COLUMNS = [
    Column("number", "Number"), Column("date", "Order date", "date"), Column("vendor", "Vendor"),
    Column("expected", "Expected", "date"), Column("taxable", "Taxable", "money"),
    Column("tax", "Tax", "money"), Column("total", "Total", "money"), Column("status", "Status"),
]


def erp_purchase_orders_report(db: Session, f: Filters) -> Report:
    stmt = (
        select(ErpPurchaseOrder, ErpVendor.legal_name)
        .join(ErpVendor, ErpVendor.id == ErpPurchaseOrder.vendor_id)
        .where(ErpPurchaseOrder.org_id == f.org_id,
               ErpPurchaseOrder.order_date >= f.start, ErpPurchaseOrder.order_date <= f.end)
        .order_by(ErpPurchaseOrder.order_date, ErpPurchaseOrder.number)
    )
    rows = [{
        "number": po.number + (f" R{po.revision}" if po.revision else ""),
        "date": _iso(po.order_date), "vendor": vendor, "expected": _iso(po.expected_date),
        "taxable": _paise(po.sub_total), "tax": _paise(po.tax_total), "total": _paise(po.grand_total),
        "status": _label(po.status),
    } for po, vendor in db.execute(stmt).all()]
    return Report(
        "erp_purchase_orders", "Purchase Orders",
        "Purchase orders dated in the range. Cancelled and rejected orders are left out of the totals.",
        _PO_COLUMNS, rows,
        _sum(rows, ["taxable", "tax", "total"], skip=lambda r: r["status"] in ("Cancelled", "Rejected")),
    )


_PURCHASE_BILL_COLUMNS = [
    Column("number", "Number"), Column("date", "Bill date", "date"), Column("type", "Type"),
    Column("supplier", "Supplier"), Column("supplier_inv_no", "Supplier inv no"),
    Column("supplier_inv_date", "Supplier inv date", "date"), Column("due_date", "Due date", "date"),
    Column("taxable", "Taxable", "money"), Column("tax", "Tax", "money"),
    Column("total", "Total", "money"), Column("paid", "Paid", "money"),
    Column("balance", "Balance", "money"), Column("status", "Status"),
]


def erp_purchase_bills_report(db: Session, f: Filters) -> Report:
    stmt = select(ErpSaleBill).where(
        ErpSaleBill.org_id == f.org_id, ErpSaleBill.doc_type.in_(["purchase", "purchase_return"]),
        ErpSaleBill.bill_date >= f.start, ErpSaleBill.bill_date <= f.end,
    ).order_by(ErpSaleBill.bill_date, ErpSaleBill.number)
    rows = []
    for bill in db.scalars(stmt).all():
        sign = -1 if bill.doc_type == "purchase_return" else 1
        total = _paise(bill.grand_total)
        paid = _paise(bill.amount_settled)
        rows.append({
            "number": bill.number, "date": _iso(bill.bill_date),
            "type": "Purchase Return" if sign < 0 else f"Purchase ({_label(bill.bill_type)})",
            "supplier": bill.party_name, "supplier_inv_no": bill.supplier_inv_no or "",
            "supplier_inv_date": _iso(bill.supplier_inv_date), "due_date": _iso(bill.due_date),
            "taxable": sign * _paise(bill.sub_total), "tax": sign * _paise(bill.tax_total),
            "total": sign * total, "paid": sign * paid, "balance": sign * max(0, total - paid),
            "status": _label(bill.status),
        })
    return Report(
        "erp_purchase_bills", "Purchase Register",
        "Purchase bills and purchase returns dated in the range (returns negative). "
        "Draft bills are listed but left out of the totals.",
        _PURCHASE_BILL_COLUMNS, rows,
        _sum(rows, ["taxable", "tax", "total", "paid", "balance"], skip=lambda r: r["status"] == "Draft"),
    )


# --------------------------------------------------------------------------- #
# Stock
# --------------------------------------------------------------------------- #

_STOCK_COLUMNS = [
    Column("code", "Code"), Column("item", "Item"), Column("category", "Category"), Column("uom", "Unit"),
    Column("on_hand", "On hand (good)", "number"), Column("reserved", "Reserved", "number"),
    Column("available", "Available", "number"), Column("other", "Other condition", "number"),
    Column("reorder_level", "Reorder level", "number"), Column("avg_cost", "Avg cost", "money"),
    Column("value", "Value", "money"), Column("below_reorder", "Below reorder"),
]


def erp_stock_summary_report(db: Session, f: Filters) -> Report:
    agg: dict[uuid.UUID, dict] = defaultdict(lambda: {"good": ZERO, "reserved": ZERO, "other": ZERO, "value": ZERO})
    for bal in db.scalars(select(ErpStockBalance).where(ErpStockBalance.org_id == f.org_id)).all():
        a = agg[bal.item_id]
        if bal.condition == StockCondition.GOOD.value:
            a["good"] += bal.quantity
            a["reserved"] += bal.reserved_qty
        else:
            a["other"] += bal.quantity
        a["value"] += bal.quantity * bal.avg_cost

    items = db.scalars(select(ErpItem).where(
        ErpItem.org_id == f.org_id, ErpItem.track_inventory.is_(True),
    ).order_by(ErpItem.name)).all()
    rows = []
    for item in items:
        a = agg.get(item.id)
        if a is None and not item.is_active:
            continue
        a = a or {"good": ZERO, "reserved": ZERO, "other": ZERO, "value": ZERO}
        total_qty = a["good"] + a["other"]
        available = a["good"] - a["reserved"]
        rows.append({
            "code": item.code, "item": item.name, "category": item.category or "", "uom": item.uom,
            "on_hand": float(a["good"]), "reserved": float(a["reserved"]),
            "available": float(available), "other": float(a["other"]),
            "reorder_level": float(item.reorder_level or 0),
            "avg_cost": _paise(a["value"] / total_qty) if total_qty else _paise(item.standard_cost),
            "value": _paise(a["value"]),
            "below_reorder": "Yes" if item.reorder_level and available <= item.reorder_level else "",
        })
    return Report(
        "erp_stock_summary", "Stock Summary",
        "Current stock of every inventory item across all stores — a snapshot, so the date "
        "range is ignored. Value is quantity x weighted average cost.",
        _STOCK_COLUMNS, rows,
        _sum(rows, ["on_hand", "reserved", "available", "other", "value"]),
    )


# --------------------------------------------------------------------------- #
# Receivables
# --------------------------------------------------------------------------- #

_RECEIVABLE_COLUMNS = [
    Column("number", "Number"), Column("date", "Date", "date"), Column("source", "Source"),
    Column("customer", "Customer"), Column("salesperson", "Salesperson"),
    Column("due_date", "Due date", "date"), Column("total", "Total", "money"),
    Column("received", "Received", "money"), Column("balance", "Balance", "money"),
    Column("days_overdue", "Days overdue", "number"),
]


def erp_receivables_report(db: Session, f: Filters) -> Report:
    names = _names(db, f.org_id)
    today = _today(f)
    rows: list[dict] = []

    def overdue(due: date | None) -> int:
        return max(0, (today - due).days) if due else 0

    stmt = select(ErpInvoice).where(
        ErpInvoice.org_id == f.org_id, ErpInvoice.status == InvoiceStatus.POSTED.value,
        ErpInvoice.kind.notin_([InvoiceKind.CREDIT_NOTE.value, InvoiceKind.PROFORMA.value]),
    )
    for inv in db.scalars(_scoped(stmt, f, ErpInvoice.salesperson_id)).all():
        balance = inv.outstanding
        if balance <= 0:
            continue
        rows.append({
            "number": inv.number or "", "date": _iso(inv.invoice_date), "source": "Invoice",
            "customer": inv.customer_name,
            "salesperson": names.get(inv.salesperson_id, "") if inv.salesperson_id else "",
            "due_date": _iso(inv.due_date), "total": _paise(inv.grand_total),
            "received": _paise((inv.amount_received or ZERO) + (inv.amount_credited or ZERO)),
            "balance": _paise(balance), "days_overdue": overdue(inv.due_date),
        })

    stmt = select(ErpSaleBill).where(
        ErpSaleBill.org_id == f.org_id, ErpSaleBill.doc_type == "bill",
        ErpSaleBill.bill_type == "credit", ErpSaleBill.status == "open",
    )
    for bill in db.scalars(_scoped(stmt, f, ErpSaleBill.created_by)).all():
        balance = (bill.grand_total or ZERO) - (bill.amount_settled or ZERO)
        if balance <= 0:
            continue
        rows.append({
            "number": bill.number, "date": _iso(bill.bill_date), "source": "Sale Bill",
            "customer": bill.party_name,
            "salesperson": names.get(bill.created_by, "") if bill.created_by else "",
            "due_date": _iso(bill.due_date), "total": _paise(bill.grand_total),
            "received": _paise(bill.amount_settled), "balance": _paise(balance),
            "days_overdue": overdue(bill.due_date),
        })

    rows.sort(key=lambda r: (-r["days_overdue"], r["date"] or ""))
    return Report(
        "erp_receivables", "Receivables Outstanding",
        "Posted invoices and credit sale bills with money still owed, as of today — a snapshot, "
        "so the date range is ignored. Most overdue first.",
        _RECEIVABLE_COLUMNS, rows, _sum(rows, ["total", "received", "balance"]),
    )


# --------------------------------------------------------------------------- #
# Vouchers
# --------------------------------------------------------------------------- #

_VOUCHER_COLUMNS = [
    Column("number", "Number"), Column("date", "Date", "date"), Column("type", "Type"),
    Column("party", "Party"), Column("narration", "Narration"),
    Column("receipt", "Received", "money"), Column("payment", "Paid", "money"),
    Column("entered_by", "Entered by"), Column("status", "Status"),
]


def erp_vouchers_report(db: Session, f: Filters) -> Report:
    names = _names(db, f.org_id)
    vouchers = db.scalars(select(ErpVoucher).where(
        ErpVoucher.org_id == f.org_id,
        ErpVoucher.voucher_date >= f.start, ErpVoucher.voucher_date <= f.end,
    ).order_by(ErpVoucher.voucher_date, ErpVoucher.number)).all()

    parties: dict[uuid.UUID, list[str]] = defaultdict(list)
    if vouchers:
        kinds = {v.id: v.voucher_type for v in vouchers}
        for vid, entry, name in db.execute(
            select(ErpVoucherLine.voucher_id, ErpVoucherLine.entry, ErpLedger.name)
            .join(ErpLedger, ErpLedger.id == ErpVoucherLine.ledger_id)
            .where(ErpVoucherLine.voucher_id.in_(list(kinds)))
            .order_by(ErpVoucherLine.sort_order)
        ):
            # The party sits on the credit side of a receipt and the debit side of a payment.
            side = "cr" if kinds[vid] == "receipt" else "dr"
            if entry == side and name not in parties[vid]:
                parties[vid].append(name)

    rows = []
    for v in vouchers:
        amount = _paise(v.amount)
        receipt = v.voucher_type == "receipt"
        rows.append({
            "number": v.number, "date": _iso(v.voucher_date), "type": _label(v.voucher_type),
            "party": ", ".join(parties.get(v.id, [])), "narration": v.narration or "",
            "receipt": amount if receipt else 0, "payment": 0 if receipt else amount,
            "entered_by": names.get(v.created_by, "") if v.created_by else "",
            "status": _label(v.status),
        })
    return Report(
        "erp_vouchers", "Receipts & Payments",
        "Receipt and payment vouchers dated in the range. Cancelled vouchers are listed "
        "but left out of the totals.",
        _VOUCHER_COLUMNS, rows, _sum(rows, ["receipt", "payment"], skip=_cancelled),
    )


# --------------------------------------------------------------------------- #
# Registry
# --------------------------------------------------------------------------- #

CATALOGUE = [
    {"key": "erp_sales_register", "title": "Sales Register", "group": "Sales"},
    {"key": "erp_sales_orders", "title": "Sales Orders", "group": "Sales"},
    {"key": "erp_receivables", "title": "Receivables Outstanding", "group": "Sales"},
    {"key": "erp_purchase_orders", "title": "Purchase Orders", "group": "Purchase"},
    {"key": "erp_purchase_bills", "title": "Purchase Register", "group": "Purchase"},
    {"key": "erp_stock_summary", "title": "Stock Summary", "group": "Inventory"},
    {"key": "erp_vouchers", "title": "Receipts & Payments", "group": "Accounts"},
]

BUILDERS = {
    "erp_sales_register": erp_sales_register_report,
    "erp_sales_orders": erp_sales_orders_report,
    "erp_receivables": erp_receivables_report,
    "erp_purchase_orders": erp_purchase_orders_report,
    "erp_purchase_bills": erp_purchase_bills_report,
    "erp_stock_summary": erp_stock_summary_report,
    "erp_vouchers": erp_vouchers_report,
}
