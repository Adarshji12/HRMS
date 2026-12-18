"""Dispatch Management → Receive from TRC: a standalone register of spares coming back from the TRC.

Revision ID: w4c9d0e1f2a3
Revises: v3b8c9d0e1f2
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "w4c9d0e1f2a3"
down_revision = "v3b8c9d0e1f2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "erp_trc_receipts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("org_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("rma_no", sa.String(60), nullable=True),
        sa.Column("incident_id", sa.String(60), nullable=True),
        sa.Column("company_name", sa.String(200), nullable=True),
        sa.Column("location", sa.String(160), nullable=True),
        sa.Column("spare_name", sa.String(200), nullable=True),
        sa.Column("part_number", sa.String(80), nullable=True),
        sa.Column("serial_number", sa.String(120), nullable=True),
        sa.Column("qty", sa.Numeric(14, 3), nullable=True),
        sa.Column("handover_date", sa.Date(), nullable=True),
        sa.Column("received_date", sa.Date(), nullable=True),
        sa.Column("received_by", sa.String(160), nullable=True),
        sa.Column("send_mode", sa.String(12), nullable=True),
        sa.Column("docket_no", sa.String(80), nullable=True),
        sa.Column("repair_status", sa.String(20), nullable=True),
        sa.Column("condition", sa.String(12), nullable=True),
        sa.Column("repair_done", sa.Text(), nullable=True),
        sa.Column("remarks", sa.Text(), nullable=True),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_erp_trc_receipts_org_id", "erp_trc_receipts", ["org_id"])


def downgrade() -> None:
    op.drop_index("ix_erp_trc_receipts_org_id", table_name="erp_trc_receipts")
    op.drop_table("erp_trc_receipts")
