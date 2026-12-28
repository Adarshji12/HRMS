"""Receive from TRC: Fault Finding and Use Spares, moved here from Handover to TRC.

Revision ID: s7d8e9f0a1b2
Revises: r6c7d8e9f0a1
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "s7d8e9f0a1b2"
down_revision = "r6c7d8e9f0a1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_trc_receipts") as t:
        t.add_column(sa.Column("fault_finding", sa.Text(), nullable=True))
        t.add_column(sa.Column("use_spares", sa.String(300), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("erp_trc_receipts") as t:
        t.drop_column("use_spares")
        t.drop_column("fault_finding")
