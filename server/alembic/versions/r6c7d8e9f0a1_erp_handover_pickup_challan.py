"""Handover to TRC: the Return Detail's Pick Up Challan the spares came back on.

Revision ID: r6c7d8e9f0a1
Revises: q5b6c7d8e9f0
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "r6c7d8e9f0a1"
down_revision = "q5b6c7d8e9f0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_trc_handovers") as t:
        t.add_column(sa.Column("pickup_challan", sa.String(80), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("erp_trc_handovers") as t:
        t.drop_column("pickup_challan")
