"""Handover to TRC: Repair Status and Condition, as Receive from TRC has.

Revision ID: g4b9c0d1e2f3
Revises: f3a8b9c0d1e2
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "g4b9c0d1e2f3"
down_revision = "f3a8b9c0d1e2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_trc_handovers") as t:
        t.add_column(sa.Column("repair_status", sa.String(20), nullable=True))
        t.add_column(sa.Column("condition", sa.String(12), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("erp_trc_handovers") as t:
        t.drop_column("condition")
        t.drop_column("repair_status")
