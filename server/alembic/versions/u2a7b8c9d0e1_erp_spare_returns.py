"""Dispatch Management → Return Detail: a standalone register of faulty spares coming back.

Revision ID: u2a7b8c9d0e1
Revises: t1f6a7b8c9d0
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "u2a7b8c9d0e1"
down_revision = "t1f6a7b8c9d0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "erp_spare_returns",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("org_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("pickup_challan", sa.String(80), nullable=True),
        sa.Column("rma_no", sa.String(60), nullable=True),
        sa.Column("incident_id", sa.String(60), nullable=True),
        sa.Column("company_name", sa.String(200), nullable=True),
        sa.Column("location", sa.String(160), nullable=True),
        sa.Column("spare_name", sa.String(200), nullable=True),
        sa.Column("part_number", sa.String(80), nullable=True),
        sa.Column("spare_description", sa.Text(), nullable=True),
        sa.Column("serial_number", sa.String(120), nullable=True),
        sa.Column("qty", sa.Numeric(14, 3), nullable=True),
        sa.Column("send_mode", sa.String(12), nullable=True),
        sa.Column("docket_no", sa.String(80), nullable=True),
        sa.Column("booking_date", sa.Date(), nullable=True),
        sa.Column("received_by", sa.String(160), nullable=True),
        sa.Column("logistics_remarks", sa.Text(), nullable=True),
        sa.Column("handover_date", sa.Date(), nullable=True),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_erp_spare_returns_org_id", "erp_spare_returns", ["org_id"])


def downgrade() -> None:
    op.drop_index("ix_erp_spare_returns_org_id", table_name="erp_spare_returns")
    op.drop_table("erp_spare_returns")
