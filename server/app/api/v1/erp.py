"""ERP HTTP surface. Thin: every handler hands off to ``app.services.erp``.

Permission is decided in the services, through ``services.erp.common.may``,
not by a dependency here — the rule is not "administrators only" but ten
capabilities with segregation of duties between them, and a router-level gate
could only ever express the first.

Items and warehouses are readable by every signed-in member of the workspace:
anybody may raise a requisition, and a requester with an empty item dropdown
cannot. Everything else checks a capability.
"""

from __future__ import annotations

import uuid
from typing import Literal
from datetime import date

from fastapi import APIRouter, Query, Request, Response, status

from app.api.deps import CurrentUser, DbSession
from app.schemas import erp as S
from app.services.erp import bill_series, billing, ledgers, lookups, masters, purchase, reports, salesmen, sales, stations, sale_bills, spare_dispatches, spare_returns, stock, trc_handovers, trc_receipts, stock_openings, vouchers, walkins
from app.services.erp.common import capabilities, get_settings, record_audit, require, row_dict

router = APIRouter(prefix="/erp", tags=["erp"])


# --------------------------------------------------------------------------- #
# Access, dashboard, settings
# --------------------------------------------------------------------------- #


@router.get("/access")
def access(viewer: CurrentUser) -> dict:
    """What this person may do in the ERP — the console hides what they may not."""
    return capabilities(viewer)


@router.get("/overview")
def overview(viewer: CurrentUser, db: DbSession) -> dict:
    return reports.overview(db, viewer)


@router.get("/dashboard")
def dashboard(viewer: CurrentUser, db: DbSession) -> dict:
    return reports.dashboard(db, viewer)


@router.get("/approvals")
def approvals(viewer: CurrentUser, db: DbSession) -> list[dict]:
    return reports.pending_approvals(db, viewer)


@router.get("/approvals/register")
def approval_register(viewer: CurrentUser, db: DbSession) -> list[dict]:
    return reports.approval_register(db, viewer)


@router.get("/settings")
def read_settings(viewer: CurrentUser, db: DbSession) -> dict:
    row = get_settings(db, viewer.org_id)
    db.commit()
    return row_dict(row)


@router.put("/settings")
def write_settings(payload: S.SettingsIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    if not viewer.role_enum.can_administer:
        from app.services.erp.common import ErpError

        raise ErpError("permission_denied", "Only an administrator changes ERP settings.", 403)
    row = get_settings(db, viewer.org_id)
    data = payload.model_dump()
    # Each account keeps an id so an invoice can name it; exactly one is the
    # default once there are any.
    accounts = data.pop("bank_accounts") or []
    for account in accounts:
        account["id"] = account.get("id") or uuid.uuid4().hex[:12]
    if accounts and not any(a["is_default"] for a in accounts):
        accounts[0]["is_default"] = True
    seen_default = False
    for account in accounts:
        account["is_default"] = account["is_default"] and not seen_default
        seen_default = seen_default or account["is_default"]
    data["bank_accounts"] = accounts
    for field, value in data.items():
        setattr(row, field, value)
    record_audit(db, viewer, "settings.saved", row, request=request, detail=payload.model_dump(mode="json"))
    db.commit()
    return row_dict(row)


# --------------------------------------------------------------------------- #
# Masters
# --------------------------------------------------------------------------- #


@router.get("/warehouses")
def list_warehouses(viewer: CurrentUser, db: DbSession, active_only: bool = False) -> list[dict]:
    return masters.list_warehouses(db, viewer, active_only=active_only)


@router.post("/warehouses", status_code=status.HTTP_201_CREATED)
def create_warehouse(payload: S.WarehouseIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return masters.save_warehouse(db, viewer, payload, request=request)


@router.put("/warehouses/{row_id}")
def update_warehouse(row_id: uuid.UUID, payload: S.WarehouseIn, viewer: CurrentUser, db: DbSession,
                     request: Request) -> dict:
    return masters.save_warehouse(db, viewer, payload, row_id, request=request)


@router.delete("/warehouses/{row_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_warehouse(row_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    masters.delete_warehouse(db, viewer, row_id, request=request)


@router.get("/items")
def list_items(viewer: CurrentUser, db: DbSession, q: str | None = None, active_only: bool = False,
               item_type: str | None = None) -> list[dict]:
    return masters.list_items(db, viewer, q=q, active_only=active_only, item_type=item_type)


@router.post("/items", status_code=status.HTTP_201_CREATED)
def create_item(payload: S.ItemIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return masters.save_item(db, viewer, payload, request=request)


@router.put("/items/{row_id}")
def update_item(row_id: uuid.UUID, payload: S.ItemIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return masters.save_item(db, viewer, payload, row_id, request=request)


@router.delete("/items/{row_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_item(row_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    masters.delete_item(db, viewer, row_id, request=request)


@router.get("/account-groups")
def list_account_groups(viewer: CurrentUser, db: DbSession) -> list[dict]:
    return ledgers.list_account_groups(db, viewer)


@router.post("/account-groups", status_code=status.HTTP_201_CREATED)
def create_account_group(payload: S.AccountGroupIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return ledgers.create_account_group(db, viewer, payload, request=request)


@router.delete("/account-groups/{group_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_account_group(group_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    ledgers.delete_account_group(db, viewer, group_id, request=request)


@router.get("/stations")
def list_stations(viewer: CurrentUser, db: DbSession) -> list[dict]:
    return stations.list_stations(db, viewer)


@router.post("/stations", status_code=status.HTTP_201_CREATED)
def create_station(payload: S.StationIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return stations.save_station(db, viewer, payload, request=request)


@router.put("/stations/{station_id}")
def update_station(station_id: uuid.UUID, payload: S.StationIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return stations.save_station(db, viewer, payload, station_id, request=request)


@router.delete("/stations/{station_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_station(station_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    stations.delete_station(db, viewer, station_id, request=request)


@router.get("/bill-series")
def list_bill_series(viewer: CurrentUser, db: DbSession) -> dict:
    return {"transactions": bill_series.transactions(), "series": bill_series.list_series(db, viewer)}


@router.post("/bill-series", status_code=status.HTTP_201_CREATED)
def create_bill_series(payload: S.BillSeriesIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return bill_series.save_series(db, viewer, payload, request=request)


@router.put("/bill-series/{series_id}")
def update_bill_series(series_id: uuid.UUID, payload: S.BillSeriesIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return bill_series.save_series(db, viewer, payload, series_id, request=request)


@router.delete("/bill-series/{series_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_bill_series(series_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    bill_series.delete_series(db, viewer, series_id, request=request)


@router.get("/lookups/{kind}")
def list_lookups(kind: str, viewer: CurrentUser, db: DbSession, q: str | None = None, active: bool | None = None) -> list[dict]:
    return lookups.list_lookups(db, viewer, kind, q=q, active=active)


@router.post("/lookups/{kind}", status_code=status.HTTP_201_CREATED)
def create_lookup(kind: str, payload: S.LookupIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return lookups.save_lookup(db, viewer, kind, payload, request=request)


@router.put("/lookups/{kind}/{row_id}")
def update_lookup(kind: str, row_id: uuid.UUID, payload: S.LookupIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return lookups.save_lookup(db, viewer, kind, payload, row_id, request=request)


@router.delete("/lookups/{kind}/{row_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_lookup(kind: str, row_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    lookups.delete_lookup(db, viewer, kind, row_id, request=request)


@router.get("/stock-openings")
def list_stock_openings(viewer: CurrentUser, db: DbSession, warehouse_id: uuid.UUID, q: str | None = None,
                        company: str | None = None, category: str | None = None, with_stock: bool = False) -> list[dict]:
    return stock_openings.list_openings(db, viewer, warehouse_id, q=q, company=company, category=category, with_stock=with_stock)


@router.get("/stock-openings/{item_id}")
def get_stock_opening_lots(item_id: uuid.UUID, warehouse_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> list[dict]:
    return stock_openings.get_lots(db, viewer, item_id, warehouse_id)


@router.put("/stock-openings/{item_id}")
def save_stock_opening_lots(item_id: uuid.UUID, payload: S.OpeningStockIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return stock_openings.save_lots(db, viewer, item_id, payload, request=request)


@router.get("/sale-bills")
def list_sale_bills(viewer: CurrentUser, db: DbSession, q: str | None = None, date_from: date | None = None, date_to: date | None = None, doc_type: str = "bill") -> list[dict]:
    return sale_bills.list_bills(db, viewer, q=q, date_from=date_from, date_to=date_to, doc_type=doc_type)


@router.post("/sale-bills", status_code=status.HTTP_201_CREATED)
def create_sale_bill(payload: S.SaleBillIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sale_bills.create_bill(db, viewer, payload, request=request)


@router.get("/sale-bills/next-number")
def sale_bill_next_number(viewer: CurrentUser, db: DbSession, doc_type: str = "quotation", on: date | None = None) -> dict:
    """The generated number the next quotation, sale return or stock issue will carry, for the form's No. box."""
    key = sale_bills.SERIES_KEY.get(doc_type)
    if key is None:
        from app.services.erp.common import peek_number as _peek
        return {"number": _peek(db, viewer.org_id, "SB", on or date.today()) if doc_type == "bill" else None}
    number = bill_series.peek_number(db, viewer.org_id, key, on or date.today())
    db.commit()
    return {"number": number}


@router.get("/sale-bills/{bill_id}")
def get_sale_bill(bill_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return sale_bills.get_bill(db, viewer, bill_id)


@router.put("/sale-bills/{bill_id}")
def update_quotation(bill_id: uuid.UUID, payload: S.SaleBillIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sale_bills.update_quotation(db, viewer, bill_id, payload, request=request)


@router.patch("/sale-bills/{bill_id}/status")
def set_quotation_status(bill_id: uuid.UUID, payload: dict, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sale_bills.set_quotation_status(db, viewer, bill_id, str(payload.get("status", "")), request=request)


# Dispatch Master → Stock: a standalone register of fresh spares sent out.
@router.get("/spare-dispatches")
def list_spare_dispatches(viewer: CurrentUser, db: DbSession, kind: Literal["stock", "dispatch"] | None = None) -> list[dict]:
    return spare_dispatches.list_spare_dispatches(db, viewer, kind)


@router.get("/spare-dispatches/next-dc")
def spare_dispatch_next_dc(viewer: CurrentUser, db: DbSession, on: date | None = None) -> dict:
    return spare_dispatches.peek_dc_number(db, viewer, on)


@router.get("/dispatch-settings/dc-format")
def get_dc_format(viewer: CurrentUser, db: DbSession) -> dict:
    return spare_dispatches.get_dc_settings(db, viewer)


@router.put("/dispatch-settings/dc-format")
def put_dc_format(payload: S.DcFormatIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return spare_dispatches.save_dc_settings(db, viewer, payload, request=request)


@router.get("/spare-returns/next-pc")
def spare_return_next_pc(viewer: CurrentUser, db: DbSession, on: date | None = None) -> dict:
    return spare_dispatches.peek_pickup_challan(db, viewer, on)


@router.get("/dispatch-settings/pc-format")
def get_pc_format(viewer: CurrentUser, db: DbSession) -> dict:
    return spare_dispatches.get_dc_settings(db, viewer, "pc")


@router.put("/dispatch-settings/pc-format")
def put_pc_format(payload: S.DcFormatIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return spare_dispatches.save_dc_settings(db, viewer, payload, request=request, kind="pc")


@router.post("/spare-dispatches", status_code=status.HTTP_201_CREATED)
def create_spare_dispatch(payload: S.SpareDispatchIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return spare_dispatches.save_spare_dispatch(db, viewer, payload, request=request)


@router.post("/spare-dispatches/stock-lines", status_code=status.HTTP_201_CREATED)
def create_stock_lines(payload: S.SpareStockBulkIn, viewer: CurrentUser, db: DbSession, request: Request) -> list[dict]:
    return spare_dispatches.save_stock_lines(db, viewer, payload, request=request)


@router.post("/spare-dispatches/dispatch-lines", status_code=status.HTTP_201_CREATED)
def create_dispatch_lines(payload: S.SpareStockBulkIn, viewer: CurrentUser, db: DbSession, request: Request) -> list[dict]:
    return spare_dispatches.save_dispatch_lines(db, viewer, payload, request=request)


@router.put("/spare-dispatches/dc-group")
def update_dispatch_group(payload: S.DispatchGroupIn, viewer: CurrentUser, db: DbSession, request: Request) -> list[dict]:
    return spare_dispatches.save_dispatch_group(db, viewer, payload, request=request)


@router.put("/spare-dispatches/{row_id}")
def update_spare_dispatch(row_id: uuid.UUID, payload: S.SpareDispatchIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return spare_dispatches.save_spare_dispatch(db, viewer, payload, row_id, request=request)


@router.delete("/spare-dispatches/{row_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_spare_dispatch(row_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    spare_dispatches.delete_spare_dispatch(db, viewer, row_id, request=request)


# Dispatch Management → Return Detail: faulty spares coming back.
@router.get("/spare-returns")
def list_spare_returns(viewer: CurrentUser, db: DbSession) -> list[dict]:
    return spare_returns.list_spare_returns(db, viewer)


@router.post("/spare-returns", status_code=status.HTTP_201_CREATED)
def create_spare_return(payload: S.SpareReturnIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return spare_returns.save_spare_return(db, viewer, payload, request=request)


@router.put("/spare-returns/{row_id}")
def update_spare_return(row_id: uuid.UUID, payload: S.SpareReturnIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return spare_returns.save_spare_return(db, viewer, payload, row_id, request=request)


@router.delete("/spare-returns/{row_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_spare_return(row_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    spare_returns.delete_spare_return(db, viewer, row_id, request=request)


# Dispatch Management → Handover to TRC: faulty spares sent to the TRC.
@router.get("/trc-handovers")
def list_trc_handovers(viewer: CurrentUser, db: DbSession) -> list[dict]:
    return trc_handovers.list_trc_handovers(db, viewer)


@router.post("/trc-handovers", status_code=status.HTTP_201_CREATED)
def create_trc_handover(payload: S.TrcHandoverIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return trc_handovers.save_trc_handover(db, viewer, payload, request=request)


@router.put("/trc-handovers/{row_id}")
def update_trc_handover(row_id: uuid.UUID, payload: S.TrcHandoverIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return trc_handovers.save_trc_handover(db, viewer, payload, row_id, request=request)


@router.delete("/trc-handovers/{row_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_trc_handover(row_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    trc_handovers.delete_trc_handover(db, viewer, row_id, request=request)


# Dispatch Management → Receive from TRC: spares coming back from the TRC.
@router.get("/trc-receipts")
def list_trc_receipts(viewer: CurrentUser, db: DbSession) -> list[dict]:
    return trc_receipts.list_trc_receipts(db, viewer)


@router.post("/trc-receipts", status_code=status.HTTP_201_CREATED)
def create_trc_receipt(payload: S.TrcReceiptIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return trc_receipts.save_trc_receipt(db, viewer, payload, request=request)


@router.put("/trc-receipts/{row_id}")
def update_trc_receipt(row_id: uuid.UUID, payload: S.TrcReceiptIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return trc_receipts.save_trc_receipt(db, viewer, payload, row_id, request=request)


@router.delete("/trc-receipts/{row_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_trc_receipt(row_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    trc_receipts.delete_trc_receipt(db, viewer, row_id, request=request)


@router.get("/walkin-customers")
def list_walkins(viewer: CurrentUser, db: DbSession, q: str | None = None, active: bool | None = None) -> list[dict]:
    return walkins.list_walkins(db, viewer, q=q, active=active)


@router.post("/walkin-customers", status_code=status.HTTP_201_CREATED)
def create_walkin(payload: S.WalkinIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return walkins.save_walkin(db, viewer, payload, request=request)


@router.put("/walkin-customers/{walkin_id}")
def update_walkin(walkin_id: uuid.UUID, payload: S.WalkinIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return walkins.save_walkin(db, viewer, payload, walkin_id, request=request)


@router.delete("/walkin-customers/{walkin_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_walkin(walkin_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    walkins.delete_walkin(db, viewer, walkin_id, request=request)


@router.get("/salesmen")
def list_salesmen(viewer: CurrentUser, db: DbSession, q: str | None = None, active: bool | None = None) -> list[dict]:
    return salesmen.list_salesmen(db, viewer, q=q, active=active)


@router.post("/salesmen", status_code=status.HTTP_201_CREATED)
def create_salesman(payload: S.SalesmanIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return salesmen.save_salesman(db, viewer, payload, request=request)


@router.put("/salesmen/{salesman_id}")
def update_salesman(salesman_id: uuid.UUID, payload: S.SalesmanIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return salesmen.save_salesman(db, viewer, payload, salesman_id, request=request)


@router.delete("/salesmen/{salesman_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_salesman(salesman_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    salesmen.delete_salesman(db, viewer, salesman_id, request=request)


@router.put("/ledger-openings")
def set_ledger_openings(payload: S.OpeningsIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return ledgers.save_openings(db, viewer, payload, request=request)


@router.post("/items/rack")
def assign_item_rack(payload: S.RackAssignIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return masters.assign_rack(db, viewer, payload, request=request)


@router.get("/accounts")
def account_tree(viewer: CurrentUser, db: DbSession, archived: bool = False) -> dict:
    return ledgers.account_tree(db, viewer, archived=archived)


@router.patch("/account-groups/{group_id}")
def update_account_group(group_id: uuid.UUID, payload: S.AccountGroupEdit, viewer: CurrentUser, db: DbSession,
                         request: Request) -> dict:
    return ledgers.update_account_group(db, viewer, group_id, payload, request=request)


@router.post("/account-groups/{group_id}/archive", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def archive_account_group(group_id: uuid.UUID, payload: S.ArchiveIn, viewer: CurrentUser, db: DbSession,
                          request: Request) -> None:
    ledgers.archive_account_group(db, viewer, group_id, payload.archived, request=request)


@router.post("/ledgers/{ledger_id}/archive")
def archive_ledger(ledger_id: uuid.UUID, payload: S.ArchiveIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return ledgers.set_ledger_active(db, viewer, ledger_id, not payload.archived, request=request)


@router.get("/ledgers")
def list_ledgers(viewer: CurrentUser, db: DbSession, q: str | None = None, active: bool | None = None) -> list[dict]:
    return ledgers.list_ledgers(db, viewer, q=q, active=active)


@router.get("/ledgers/{ledger_id}")
def get_ledger(ledger_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return ledgers.get_ledger(db, viewer, ledger_id)


@router.post("/ledgers", status_code=status.HTTP_201_CREATED)
def create_ledger(payload: S.LedgerIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return ledgers.save_ledger(db, viewer, payload, request=request)


@router.put("/ledgers/{ledger_id}")
def update_ledger(ledger_id: uuid.UUID, payload: S.LedgerIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return ledgers.save_ledger(db, viewer, payload, ledger_id, request=request)


@router.delete("/ledgers/{ledger_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_ledger(ledger_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    ledgers.delete_ledger(db, viewer, ledger_id, request=request)


@router.get("/vendors")
def list_vendors(viewer: CurrentUser, db: DbSession, q: str | None = None, status: str | None = None) -> list[dict]:
    return masters.list_vendors(db, viewer, q=q, status=status)


@router.get("/vendors/{vendor_id}")
def get_vendor(vendor_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return masters.get_vendor(db, viewer, vendor_id)


@router.post("/vendors", status_code=status.HTTP_201_CREATED)
def create_vendor(payload: S.VendorIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return masters.save_vendor(db, viewer, payload, request=request)


@router.put("/vendors/{vendor_id}")
def update_vendor(vendor_id: uuid.UUID, payload: S.VendorIn, viewer: CurrentUser, db: DbSession,
                  request: Request) -> dict:
    return masters.save_vendor(db, viewer, payload, vendor_id, request=request)


@router.delete("/vendors/{vendor_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_vendor(vendor_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> None:
    masters.delete_vendor(db, viewer, vendor_id, request=request)


@router.post("/vendors/{vendor_id}/submit")
def submit_vendor(vendor_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return masters.submit_vendor(db, viewer, vendor_id, request=request)


@router.post("/vendors/{vendor_id}/decide")
def decide_vendor(vendor_id: uuid.UUID, payload: S.DecisionIn, viewer: CurrentUser, db: DbSession,
                  request: Request) -> dict:
    return masters.decide_vendor(db, viewer, vendor_id, payload, request=request)


@router.post("/vendors/{vendor_id}/status")
def vendor_status(vendor_id: uuid.UUID, payload: S.VendorStatusIn, viewer: CurrentUser, db: DbSession,
                  request: Request) -> dict:
    return masters.set_vendor_status(db, viewer, vendor_id, payload, request=request)


@router.post("/vendors/{vendor_id}/banks", status_code=status.HTTP_201_CREATED)
def add_bank(vendor_id: uuid.UUID, payload: S.VendorBankIn, viewer: CurrentUser, db: DbSession,
             request: Request) -> dict:
    return masters.add_vendor_bank(db, viewer, vendor_id, payload, request=request)


@router.post("/vendors/{vendor_id}/banks/{bank_id}/verify")
def verify_bank(vendor_id: uuid.UUID, bank_id: uuid.UUID, payload: S.DecisionIn, viewer: CurrentUser,
                db: DbSession, request: Request) -> dict:
    return masters.verify_vendor_bank(db, viewer, vendor_id, bank_id, payload, request=request)


@router.get("/customers")
def list_customers(viewer: CurrentUser, db: DbSession, q: str | None = None) -> list[dict]:
    return masters.list_customer_accounts(db, viewer, q=q)


@router.post("/customers/from-ledger")
def customer_from_ledger(payload: S.LedgerRefIn, viewer: CurrentUser, db: DbSession) -> dict:
    """The customer account for a ledger picked on a sale, made if the ledger has none yet."""
    return masters.customer_for_ledger(db, viewer, payload.ledger_id)


@router.get("/customers/{customer_id}")
def get_customer(customer_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return masters.get_customer_account(db, viewer, customer_id)


@router.put("/customers/{customer_id}")
def save_customer(customer_id: uuid.UUID, payload: S.CustomerAccountIn, viewer: CurrentUser, db: DbSession,
                  request: Request) -> dict:
    return masters.save_customer_account(db, viewer, customer_id, payload, request=request)


@router.post("/customers/{customer_id}/hold")
def customer_hold(customer_id: uuid.UUID, payload: S.CreditHoldIn, viewer: CurrentUser, db: DbSession,
                  request: Request) -> dict:
    return masters.set_credit_hold(db, viewer, customer_id, payload, request=request)


@router.post("/customers/{customer_id}/sites", status_code=status.HTTP_201_CREATED)
def add_site(customer_id: uuid.UUID, payload: S.CustomerSiteIn, viewer: CurrentUser, db: DbSession,
             request: Request) -> dict:
    return masters.add_site(db, viewer, customer_id, payload, request=request)


@router.put("/customers/{customer_id}/sites/{site_id}")
def update_site(customer_id: uuid.UUID, site_id: uuid.UUID, payload: S.CustomerSiteIn, viewer: CurrentUser,
                db: DbSession, request: Request) -> dict:
    return masters.add_site(db, viewer, customer_id, payload, site_id, request=request)


# --------------------------------------------------------------------------- #
# Requisitions
# --------------------------------------------------------------------------- #


@router.get("/requisitions")
def list_requisitions(viewer: CurrentUser, db: DbSession, status: str | None = None, mine: bool = False) -> list[dict]:
    return purchase.list_requisitions(db, viewer, status=status, mine=mine)


@router.get("/requisitions/{req_id}")
def get_requisition(req_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return purchase.get_requisition(db, viewer, req_id)


@router.post("/requisitions", status_code=status.HTTP_201_CREATED)
def create_requisition(payload: S.RequisitionIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.save_requisition(db, viewer, payload, request=request)


@router.put("/requisitions/{req_id}")
def update_requisition(req_id: uuid.UUID, payload: S.RequisitionIn, viewer: CurrentUser, db: DbSession,
                       request: Request) -> dict:
    return purchase.save_requisition(db, viewer, payload, req_id, request=request)


@router.post("/requisitions/{req_id}/submit")
def submit_requisition(req_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.submit_requisition(db, viewer, req_id, request=request)


@router.post("/requisitions/{req_id}/decide")
def decide_requisition(req_id: uuid.UUID, payload: S.DecisionIn, viewer: CurrentUser, db: DbSession,
                       request: Request) -> dict:
    return purchase.decide_requisition(db, viewer, req_id, payload, request=request)


@router.post("/requisitions/{req_id}/revise")
def revise_requisition(req_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.revise_requisition(db, viewer, req_id, request=request)


@router.post("/requisitions/{req_id}/cancel")
def cancel_requisition(req_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession,
                       request: Request) -> dict:
    return purchase.cancel_requisition(db, viewer, req_id, payload.reason, request=request)


@router.post("/requisitions/{req_id}/purchase-order", status_code=status.HTTP_201_CREATED)
def requisition_to_po(req_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request,
                      vendor_id: uuid.UUID = Query()) -> dict:
    return purchase.po_from_requisition(db, viewer, req_id, vendor_id, request=request)


# --------------------------------------------------------------------------- #
# RFQs
# --------------------------------------------------------------------------- #


@router.get("/rfqs")
def list_rfqs(viewer: CurrentUser, db: DbSession) -> list[dict]:
    return purchase.list_rfqs(db, viewer)


@router.get("/rfqs/{rfq_id}")
def get_rfq(rfq_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return purchase.get_rfq(db, viewer, rfq_id)


@router.post("/rfqs", status_code=status.HTTP_201_CREATED)
def create_rfq(payload: S.RfqIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.create_rfq(db, viewer, payload, request=request)


@router.put("/rfqs/{rfq_id}")
def update_rfq(rfq_id: uuid.UUID, payload: S.RfqIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.update_rfq(db, viewer, rfq_id, payload, request=request)


@router.post("/rfqs/{rfq_id}/vendors")
def invite_rfq_vendors(rfq_id: uuid.UUID, payload: S.RfqVendorsIn, viewer: CurrentUser, db: DbSession,
                       request: Request) -> dict:
    return purchase.invite_vendors(db, viewer, rfq_id, payload, request=request)


@router.post("/rfqs/{rfq_id}/issue")
def issue_rfq(rfq_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.issue_rfq(db, viewer, rfq_id, request=request)


@router.post("/rfqs/{rfq_id}/quotes", status_code=status.HTTP_201_CREATED)
def add_quote(rfq_id: uuid.UUID, payload: S.VendorQuoteIn, viewer: CurrentUser, db: DbSession,
              request: Request) -> dict:
    return purchase.add_quote(db, viewer, rfq_id, payload, request=request)


@router.get("/rfqs/{rfq_id}/comparison")
def rfq_comparison(rfq_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return purchase.comparison(db, viewer, rfq_id)


@router.post("/rfqs/{rfq_id}/award")
def award_rfq(rfq_id: uuid.UUID, payload: S.AwardIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.award(db, viewer, rfq_id, payload, request=request)


@router.post("/rfqs/{rfq_id}/cancel")
def cancel_rfq(rfq_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.cancel_rfq(db, viewer, rfq_id, payload.reason, request=request)


@router.post("/rfqs/{rfq_id}/purchase-order", status_code=status.HTTP_201_CREATED)
def rfq_to_po(rfq_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.po_from_quote(db, viewer, rfq_id, request=request)


# --------------------------------------------------------------------------- #
# Purchase orders
# --------------------------------------------------------------------------- #


@router.get("/purchase-orders")
def list_pos(viewer: CurrentUser, db: DbSession, status: str | None = None, vendor_id: uuid.UUID | None = None,
             q: str | None = None, ledger_id: uuid.UUID | None = None) -> list[dict]:
    return purchase.list_purchase_orders(db, viewer, status=status, vendor_id=vendor_id, q=q, ledger_id=ledger_id)


@router.get("/purchase-orders/next-number")
def po_next_number(viewer: CurrentUser, db: DbSession, on: date | None = None) -> dict:
    return purchase.peek_po_number(db, viewer, on)


@router.get("/purchase-orders/{po_id}")
def get_po(po_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return purchase.get_purchase_order(db, viewer, po_id)


@router.post("/purchase-orders", status_code=status.HTTP_201_CREATED)
def create_po(payload: S.PurchaseOrderIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.save_purchase_order(db, viewer, payload, request=request)


@router.put("/purchase-orders/{po_id}")
def update_po(po_id: uuid.UUID, payload: S.PurchaseOrderIn, viewer: CurrentUser, db: DbSession,
              request: Request) -> dict:
    return purchase.save_purchase_order(db, viewer, payload, po_id, request=request)


@router.post("/purchase-orders/{po_id}/send")
def send_purchase_order(po_id: uuid.UUID, payload: S.SendOrderIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.send_to_vendor(db, viewer, po_id, payload, request=request)


@router.post("/purchase-orders/{po_id}/attachments", status_code=status.HTTP_201_CREATED)
def po_add_attachment(po_id: uuid.UUID, payload: S.AttachmentIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.add_attachment(db, viewer, po_id, payload, request=request)


@router.get("/purchase-orders/{po_id}/attachments/{att_id}")
def po_get_attachment(po_id: uuid.UUID, att_id: str, viewer: CurrentUser, db: DbSession) -> dict:
    return purchase.get_attachment(db, viewer, po_id, att_id)


@router.delete("/purchase-orders/{po_id}/attachments/{att_id}")
def po_remove_attachment(po_id: uuid.UUID, att_id: str, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.remove_attachment(db, viewer, po_id, att_id, request=request)


@router.post("/purchase-orders/{po_id}/submit")
def submit_po(po_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.submit_purchase_order(db, viewer, po_id, request=request)


@router.post("/purchase-orders/{po_id}/decide")
def decide_po(po_id: uuid.UUID, payload: S.DecisionIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.decide_purchase_order(db, viewer, po_id, payload, request=request)


@router.post("/purchase-orders/{po_id}/acknowledge")
def acknowledge_po(po_id: uuid.UUID, payload: S.AcknowledgeIn, viewer: CurrentUser, db: DbSession,
                   request: Request) -> dict:
    return purchase.acknowledge(db, viewer, po_id, payload, request=request)


@router.post("/purchase-orders/{po_id}/amend")
def amend_po(po_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.amend(db, viewer, po_id, payload.reason, request=request)


@router.post("/purchase-orders/{po_id}/cancel")
def cancel_po(po_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.cancel_purchase_order(db, viewer, po_id, payload.reason, request=request)


@router.delete("/purchase-orders/{po_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_po(po_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> Response:
    purchase.delete_purchase_order(db, viewer, po_id, request=request)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/purchase-orders/{po_id}/short-close")
def short_close_po(po_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession,
                   request: Request) -> dict:
    return purchase.short_close(db, viewer, po_id, payload.reason, request=request)


@router.post("/purchase-orders/{po_id}/waive-ld")
def waive_ld(po_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.waive_ld(db, viewer, po_id, payload.reason, request=request)


# --------------------------------------------------------------------------- #
# Goods receipts
# --------------------------------------------------------------------------- #


@router.get("/goods-receipts")
def list_grns(viewer: CurrentUser, db: DbSession, po_id: uuid.UUID | None = None) -> list[dict]:
    return purchase.list_receipts(db, viewer, po_id=po_id)


@router.get("/goods-receipts/{grn_id}")
def get_grn(grn_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return purchase.get_receipt(db, viewer, grn_id)


@router.post("/goods-receipts", status_code=status.HTTP_201_CREATED)
def post_grn(payload: S.GoodsReceiptIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return purchase.post_receipt(db, viewer, payload, request=request)


@router.post("/goods-receipts/{grn_id}/reverse")
def reverse_grn(grn_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession,
                request: Request) -> dict:
    return purchase.reverse_receipt(db, viewer, grn_id, payload.reason, request=request)


# --------------------------------------------------------------------------- #
# Stock
# --------------------------------------------------------------------------- #


def _stock_reader(viewer) -> None:
    from app.services.erp.common import may

    if not any(may(viewer, f) for f in ("can_manage_inventory", "can_approve_stock", "can_manage_procurement",
                                         "can_manage_sales_orders")):
        require(viewer, "can_manage_inventory")


@router.get("/stock")
def list_stock(viewer: CurrentUser, db: DbSession, item_id: uuid.UUID | None = None,
               warehouse_id: uuid.UUID | None = None, condition: str | None = None) -> list[dict]:
    _stock_reader(viewer)
    return stock.list_balances(db, viewer, item_id=item_id, warehouse_id=warehouse_id, condition=condition)


@router.get("/stock/movements")
def list_movements(viewer: CurrentUser, db: DbSession, item_id: uuid.UUID | None = None,
                   warehouse_id: uuid.UUID | None = None, ref_id: uuid.UUID | None = None) -> list[dict]:
    _stock_reader(viewer)
    return stock.list_movements(db, viewer, item_id=item_id, warehouse_id=warehouse_id, ref_id=ref_id)


@router.get("/stock/serials")
def search_serials(viewer: CurrentUser, db: DbSession, q: str = Query(min_length=2)) -> list[dict]:
    _stock_reader(viewer)
    return stock.find_serial(db, viewer, q)


@router.get("/stock/serials/available")
def available_serials(viewer: CurrentUser, db: DbSession, item_id: uuid.UUID, warehouse_id: uuid.UUID,
                      condition: str = "good") -> list[str]:
    _stock_reader(viewer)
    return stock.serials_in(db, viewer, item_id, warehouse_id, condition)


@router.get("/stock-docs")
def list_stock_docs(viewer: CurrentUser, db: DbSession, kind: str | None = None, status: str | None = None) -> list[dict]:
    _stock_reader(viewer)
    return stock.list_docs(db, viewer, kind=kind, status=status)


@router.get("/stock-docs/parties")
def stock_doc_parties(viewer: CurrentUser, db: DbSession) -> dict:
    return stock.doc_parties(db, viewer)


@router.get("/stock-docs/{doc_id}")
def get_stock_doc(doc_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    _stock_reader(viewer)
    return stock.get_doc(db, viewer, doc_id)


@router.post("/stock-docs", status_code=status.HTTP_201_CREATED)
def create_stock_doc(payload: S.StockDocIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return stock.save_doc(db, viewer, payload, request=request)


@router.put("/stock-docs/{doc_id}")
def update_stock_doc(doc_id: uuid.UUID, payload: S.StockDocIn, viewer: CurrentUser, db: DbSession,
                     request: Request) -> dict:
    return stock.save_doc(db, viewer, payload, doc_id, request=request)


@router.post("/stock-docs/{doc_id}/post")
def post_stock_doc(doc_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return stock.post_doc(db, viewer, doc_id, request=request)


@router.post("/stock-docs/{doc_id}/receive")
def receive_stock_doc(doc_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return stock.receive_transfer(db, viewer, doc_id, request=request)


@router.post("/stock-docs/{doc_id}/submit")
def submit_stock_doc(doc_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return stock.submit_adjustment(db, viewer, doc_id, request=request)


@router.post("/stock-docs/{doc_id}/decide")
def decide_stock_doc(doc_id: uuid.UUID, payload: S.DecisionIn, viewer: CurrentUser, db: DbSession,
                     request: Request) -> dict:
    return stock.decide_adjustment(db, viewer, doc_id, payload, request=request)


@router.post("/stock-docs/{doc_id}/cancel")
def cancel_stock_doc(doc_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession,
                     request: Request) -> dict:
    return stock.cancel_doc(db, viewer, doc_id, payload.reason, request=request)


# --------------------------------------------------------------------------- #
# Sales orders and dispatch
# --------------------------------------------------------------------------- #


@router.get("/sales-orders")
def list_sales_orders(viewer: CurrentUser, db: DbSession, status: str | None = None,
                      customer_id: uuid.UUID | None = None, q: str | None = None,
                      date_from: date | None = None, date_to: date | None = None) -> list[dict]:
    return sales.list_orders(db, viewer, status=status, customer_id=customer_id, q=q,
                             date_from=date_from, date_to=date_to)


@router.get("/sales-orders/page")
def page_sales_orders(
    viewer: CurrentUser, db: DbSession, status: str | None = None, approval: str | None = None,
    delivery: str | None = None, customer_id: uuid.UUID | None = None, q: str | None = None,
    date_from: date | None = None, date_to: date | None = None,
    sort: str = Query(default="created", pattern="^(created|number|order_date|customer|required_by|grand_total|invoiced|pending|approval|delivery)$"),
    direction: str = Query(default="desc", pattern="^(asc|desc)$"),
    page: int = Query(default=1, ge=1), page_size: int = Query(default=25, ge=1, le=200),
) -> dict:
    return sales.page_orders(db, viewer, status=status, approval=approval, delivery=delivery, customer_id=customer_id,
                             q=q, date_from=date_from, date_to=date_to, sort=sort, direction=direction,
                             page=page, page_size=page_size)


@router.get("/sales-orders/next-number")
def so_next_number(viewer: CurrentUser, db: DbSession, on: date | None = None) -> dict:
    return sales.peek_order_number(db, viewer, on)


@router.post("/sales-orders/{so_id}/attachments", status_code=status.HTTP_201_CREATED)
def so_add_attachment(so_id: uuid.UUID, payload: S.AttachmentIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sales.add_attachment(db, viewer, so_id, payload, request=request)


@router.get("/sales-orders/{so_id}/attachments/{att_id}")
def so_get_attachment(so_id: uuid.UUID, att_id: str, viewer: CurrentUser, db: DbSession) -> dict:
    return sales.get_attachment(db, viewer, so_id, att_id)


@router.delete("/sales-orders/{so_id}/attachments/{att_id}")
def so_remove_attachment(so_id: uuid.UUID, att_id: str, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sales.remove_attachment(db, viewer, so_id, att_id, request=request)


@router.get("/sales-orders/{so_id}")
def get_sales_order(so_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return sales.get_order(db, viewer, so_id)


@router.post("/sales-orders", status_code=status.HTTP_201_CREATED)
def create_sales_order(payload: S.SalesOrderIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sales.save_order(db, viewer, payload, request=request)


@router.post("/sales-orders/from-quotation", status_code=status.HTTP_201_CREATED)
def sales_order_from_quotation(payload: S.FromQuotationIn, viewer: CurrentUser, db: DbSession,
                               request: Request) -> dict:
    return sales.from_quotation(db, viewer, payload.quotation_id, request=request)


@router.put("/sales-orders/{so_id}")
def update_sales_order(so_id: uuid.UUID, payload: S.SalesOrderIn, viewer: CurrentUser, db: DbSession,
                       request: Request) -> dict:
    return sales.save_order(db, viewer, payload, so_id, request=request)


@router.delete("/sales-orders/{so_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_sales_order(so_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> Response:
    sales.delete_order(db, viewer, so_id, request=request)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/sales-orders/{so_id}/send")
def send_sales_order(so_id: uuid.UUID, payload: S.SendOrderIn, viewer: CurrentUser, db: DbSession,
                     request: Request) -> dict:
    return sales.send_to_customer(db, viewer, so_id, payload, request=request)


@router.post("/sales-orders/{so_id}/submit")
def submit_sales_order(so_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sales.submit_order(db, viewer, so_id, request=request)


@router.post("/sales-orders/{so_id}/decide")
def decide_sales_order(so_id: uuid.UUID, payload: S.DecisionIn, viewer: CurrentUser, db: DbSession,
                       request: Request) -> dict:
    return sales.decide_order(db, viewer, so_id, payload, request=request)


@router.post("/sales-orders/{so_id}/revise")
def revise_sales_order(so_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sales.revise_order(db, viewer, so_id, request=request)


@router.post("/sales-orders/{so_id}/hold")
def hold_sales_order(so_id: uuid.UUID, payload: S.HoldIn, viewer: CurrentUser, db: DbSession,
                     request: Request) -> dict:
    return sales.set_hold(db, viewer, so_id, payload, request=request)


@router.post("/sales-orders/{so_id}/reserve")
def reserve_sales_order(so_id: uuid.UUID, payload: S.ReserveIn, viewer: CurrentUser, db: DbSession,
                        request: Request) -> dict:
    return sales.reserve(db, viewer, so_id, payload, request=request)


@router.post("/sales-orders/{so_id}/unreserve")
def unreserve_sales_order(so_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sales.unreserve(db, viewer, so_id, request=request)


@router.post("/sales-orders/{so_id}/shortage-requisition", status_code=status.HTTP_201_CREATED)
def shortage_requisition(so_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sales.raise_shortage_requisition(db, viewer, so_id, request=request)


@router.post("/sales-orders/{so_id}/cancel")
def cancel_sales_order(so_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession,
                       request: Request) -> dict:
    return sales.cancel_order(db, viewer, so_id, payload.reason, request=request)


@router.post("/sales-orders/{so_id}/close")
def close_sales_order(so_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession,
                      request: Request) -> dict:
    return sales.short_close(db, viewer, so_id, payload.reason, request=request)


@router.post("/milestones/{milestone_id}/ready")
def milestone_ready(milestone_id: uuid.UUID, payload: S.MilestoneReadyIn, viewer: CurrentUser, db: DbSession,
                    request: Request) -> dict:
    return sales.mark_milestone_ready(db, viewer, milestone_id, payload, request=request)


@router.get("/dispatches")
def list_dispatches(viewer: CurrentUser, db: DbSession, status: str | None = None,
                    uninvoiced: bool = False) -> list[dict]:
    return sales.list_dispatches(db, viewer, status=status, uninvoiced=uninvoiced)


@router.get("/dispatches/{dispatch_id}")
def get_dispatch(dispatch_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return sales.get_dispatch(db, viewer, dispatch_id)


@router.post("/dispatches", status_code=status.HTTP_201_CREATED)
def create_dispatch(payload: S.DispatchIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sales.create_dispatch(db, viewer, payload, request=request)


@router.put("/dispatches/{dispatch_id}/transport")
def update_dispatch_transport(dispatch_id: uuid.UUID, payload: S.DispatchTransportIn, viewer: CurrentUser,
                              db: DbSession, request: Request) -> dict:
    return sales.update_transport(db, viewer, dispatch_id, payload, request=request)


@router.post("/dispatches/{dispatch_id}/deliver")
def deliver_dispatch(dispatch_id: uuid.UUID, payload: S.DeliveryIn, viewer: CurrentUser, db: DbSession,
                     request: Request) -> dict:
    return sales.deliver(db, viewer, dispatch_id, payload, request=request)


@router.post("/dispatches/{dispatch_id}/returns", status_code=status.HTTP_201_CREATED)
def record_return(dispatch_id: uuid.UUID, payload: S.SalesReturnIn, viewer: CurrentUser, db: DbSession,
                  request: Request) -> dict:
    return sales.record_return(db, viewer, dispatch_id, payload, request=request)


@router.post("/sales-orders/{so_id}/amend")
def amend_sales_order(so_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession,
                      request: Request) -> dict:
    return sales.amend_order(db, viewer, so_id, payload.reason, request=request)


@router.post("/sales-orders/{so_id}/duplicate", status_code=status.HTTP_201_CREATED)
def duplicate_sales_order(so_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return sales.duplicate_order(db, viewer, so_id, request=request)


@router.post("/dispatches/{dispatch_id}/cancel")
def cancel_dispatch(dispatch_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession,
                    request: Request) -> dict:
    return sales.cancel_dispatch(db, viewer, dispatch_id, payload.reason, request=request)


# --------------------------------------------------------------------------- #
# Billing
# --------------------------------------------------------------------------- #


@router.get("/invoices")
def list_invoices(viewer: CurrentUser, db: DbSession, kind: str | None = None, status: str | None = None,
                  customer_id: uuid.UUID | None = None, q: str | None = None,
                  outstanding_only: bool = False) -> list[dict]:
    return billing.list_invoices(db, viewer, kind=kind, status=status, customer_id=customer_id, q=q,
                                 outstanding_only=outstanding_only)


@router.get("/invoices/ageing")
def invoice_ageing(viewer: CurrentUser, db: DbSession) -> dict:
    return billing.ageing(db, viewer)


@router.get("/invoices/next-number")
def invoice_next_number(viewer: CurrentUser, db: DbSession, kind: str = "service", on: date | None = None) -> dict:
    return billing.peek_number(db, viewer, kind, on)


@router.get("/invoices/{invoice_id}")
def get_invoice(invoice_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return billing.get_invoice(db, viewer, invoice_id)


@router.post("/invoices", status_code=status.HTTP_201_CREATED)
def create_invoice(payload: S.InvoiceIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return billing.save_manual(db, viewer, payload, request=request)


@router.put("/invoices/{invoice_id}")
def update_invoice(invoice_id: uuid.UUID, payload: S.InvoiceIn, viewer: CurrentUser, db: DbSession,
                   request: Request) -> dict:
    return billing.save_manual(db, viewer, payload, invoice_id, request=request)


@router.post("/invoices/from-dispatch", status_code=status.HTTP_201_CREATED)
def invoice_from_dispatch(payload: S.InvoiceFromDispatchIn, viewer: CurrentUser, db: DbSession,
                          request: Request) -> dict:
    return billing.from_dispatch(db, viewer, payload, request=request)


@router.post("/invoices/from-milestone", status_code=status.HTTP_201_CREATED)
def invoice_from_milestone(payload: S.InvoiceFromMilestoneIn, viewer: CurrentUser, db: DbSession,
                           request: Request) -> dict:
    return billing.from_milestone(db, viewer, payload, request=request)


@router.post("/invoices/{invoice_id}/post")
def post_invoice(invoice_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return billing.post_invoice(db, viewer, invoice_id, request=request)


@router.post("/invoices/{invoice_id}/cancel")
def cancel_invoice(invoice_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession,
                   request: Request) -> dict:
    return billing.cancel_invoice(db, viewer, invoice_id, payload.reason, request=request)


@router.post("/invoices/{invoice_id}/uncancel")
def uncancel_invoice(invoice_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return billing.uncancel_invoice(db, viewer, invoice_id, request=request)


@router.delete("/invoices/{invoice_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_invoice(invoice_id: uuid.UUID, viewer: CurrentUser, db: DbSession, request: Request) -> Response:
    billing.delete_draft(db, viewer, invoice_id, request=request)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/credit-notes", status_code=status.HTTP_201_CREATED)
def create_credit_note(payload: S.CreditNoteIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return billing.create_credit_note(db, viewer, payload, request=request)


@router.post("/credit-notes/{cn_id}/decide")
def decide_credit_note(cn_id: uuid.UUID, payload: S.DecisionIn, viewer: CurrentUser, db: DbSession,
                       request: Request) -> dict:
    return billing.decide_credit_note(db, viewer, cn_id, payload, request=request)


@router.get("/receipts")
def list_receipts(viewer: CurrentUser, db: DbSession, customer_id: uuid.UUID | None = None) -> list[dict]:
    return billing.list_receipts(db, viewer, customer_id=customer_id)


@router.post("/receipts", status_code=status.HTTP_201_CREATED)
def record_receipt(payload: S.ReceiptIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return billing.record_receipt(db, viewer, payload, request=request)


@router.patch("/receipts/{receipt_id}")
def correct_receipt(receipt_id: uuid.UUID, payload: S.ReceiptCorrectionIn, viewer: CurrentUser, db: DbSession,
                    request: Request) -> dict:
    return billing.correct_receipt(db, viewer, receipt_id, payload, request=request)


@router.get("/receipts/{receipt_id}/proof")
def receipt_proof(receipt_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return billing.receipt_proof(db, viewer, receipt_id)


@router.post("/receipts/{receipt_id}/reverse")
def reverse_receipt(receipt_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession,
                    request: Request) -> dict:
    return billing.reverse_receipt(db, viewer, receipt_id, payload.reason, request=request)



# --------------------------------------------------------------------------- #
# Vouchers (receipt / payment)
# --------------------------------------------------------------------------- #


@router.get("/vouchers/ledger-balance/{ledger_id}")
def voucher_ledger_balance(ledger_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return vouchers.ledger_balance(db, viewer, ledger_id)


@router.get("/vouchers/{voucher_type}/pending")
def voucher_pending(
    voucher_type: str, ledger_id: uuid.UUID, viewer: CurrentUser, db: DbSession, voucher_id: uuid.UUID | None = None,
) -> list[dict]:
    """The bills a receipt (sale) or payment (purchase) can settle for this party; with ``voucher_id``, as that voucher
    is being edited (what it settled counts as pending again)."""
    return vouchers.pending_documents(db, viewer, voucher_type, ledger_id, voucher_id)


@router.get("/vouchers/{voucher_type}/next-number")
def voucher_next_number(voucher_type: str, viewer: CurrentUser, db: DbSession, on: date | None = None) -> dict:
    return vouchers.next_voucher_number(db, viewer, voucher_type, on or date.today())


@router.get("/vouchers/{voucher_type}")
def list_vouchers(
    voucher_type: str, viewer: CurrentUser, db: DbSession, start: date | None = None, end: date | None = None,
) -> list[dict]:
    return vouchers.list_vouchers(db, viewer, voucher_type, start=start, end=end)


@router.post("/vouchers/{voucher_type}", status_code=status.HTTP_201_CREATED)
def create_voucher(voucher_type: str, payload: S.VoucherIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return vouchers.create_voucher(db, viewer, voucher_type, payload, request=request)


@router.get("/vouchers/item/{voucher_id}")
def get_voucher(voucher_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    return vouchers.get_voucher(db, viewer, voucher_id)


@router.put("/vouchers/item/{voucher_id}")
def update_voucher(voucher_id: uuid.UUID, payload: S.VoucherIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return vouchers.update_voucher(db, viewer, voucher_id, payload, request=request)


@router.post("/vouchers/item/{voucher_id}/cancel")
def cancel_voucher(voucher_id: uuid.UUID, payload: S.ReasonIn, viewer: CurrentUser, db: DbSession, request: Request) -> dict:
    return vouchers.cancel_voucher(db, viewer, voucher_id, payload.reason, request=request)
