"""A Cash in hand ledger for every company that keeps ERP books and has none

Receipt and payment vouchers start their cash line on it.

Revision ID: m3b9c1d6e8fa
Revises: l2a8b0c5d7e9
"""

import sqlalchemy as sa
from alembic import op

revision = "m3b9c1d6e8fa"
down_revision = "l2a8b0c5d7e9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    from app.models.erp import ErpLedger

    bind = op.get_bind()
    ledgers = ErpLedger.__table__
    # Companies that already use the books: they have ledgers or account groups.
    orgs = {r[0] for r in bind.execute(sa.select(ledgers.c.org_id).distinct())}
    groups = sa.table("erp_account_groups", sa.column("org_id", sa.Uuid()))
    orgs |= {r[0] for r in bind.execute(sa.select(groups.c.org_id).distinct())}
    for org_id in orgs:
        rows = bind.execute(sa.select(ledgers.c.name, ledgers.c.account_group, ledgers.c.code).where(ledgers.c.org_id == org_id)).all()
        has_cash = any(
            "cash" in (n or "").lower() or "cash in hand" in (g or "").lower().replace("-", " ")
            for n, g, _ in rows
        )
        if has_cash:
            continue
        code = "CASH-01"
        taken = {c for _, _, c in rows}
        while code in taken:
            code += "X"
        bind.execute(ledgers.insert().values(
            org_id=org_id, code=code, name="Cash in hand", account_group="Cash-in-hand",
            balancing_method="on_account", opening_balance=0, opening_type="dr", is_active=True,
        ))


def downgrade() -> None:
    pass
