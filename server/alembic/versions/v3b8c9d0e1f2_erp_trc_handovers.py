"""Dispatch Management → Handover to TRC: a standalone register of faulty spares sent to the TRC.

Revision ID: v3b8c9d0e1f2
Revises: u2a7b8c9d0e1
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "v3b8c9d0e1f2"
down_revision = "u2a7b8c9d0e1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "erp_trc_handovers",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("org_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("rma_no", sa.String(60), nullable=True),
        sa.Column("incident_id", sa.String(60), nullable=True),
        sa.Column("company_name", sa.String(200), nullable=True),
        sa.Column("location", sa.String(160), nullable=True),
        sa.Column("spare_name", sa.String(200), nullable=True),
        sa.Column("part_number", sa.String(80), nullable=True),
        sa.Column("spare_description", sa.Text(), nullable=True),
        sa.Column("serial_number", sa.String(120), nullable=True),
        sa.Column("qty", sa.Numeric(14, 3), nullable=True),
        sa.Column("reported_fault", sa.Text(), nullable=True),
        sa.Column("fault_finding", sa.Text(), nullable=True),
        sa.Column("use_spares", sa.String(300), nullable=True),
        sa.Column("status", sa.String(60), nullable=True),
        sa.Column("final_remarks", sa.Text(), nullable=True),
        sa.Column("returned_date", sa.Date(), nullable=True),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_erp_trc_handovers_org_id", "erp_trc_handovers", ["org_id"])


def downgrade() -> None:
    op.drop_index("ix_erp_trc_handovers_org_id", table_name="erp_trc_handovers")
    op.drop_table("erp_trc_handovers")
