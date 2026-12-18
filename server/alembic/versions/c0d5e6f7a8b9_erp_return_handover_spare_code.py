"""Return Detail and Handover to TRC: a spare code on each entry, as Stock and Receive from TRC have.

Revision ID: c0d5e6f7a8b9
Revises: b9c4d5e6f7a8
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "c0d5e6f7a8b9"
down_revision = "b9c4d5e6f7a8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("erp_spare_returns", "erp_trc_handovers"):
        with op.batch_alter_table(table) as t:
            t.add_column(sa.Column("spare_code", sa.String(60), nullable=True))


def downgrade() -> None:
    for table in ("erp_spare_returns", "erp_trc_handovers"):
        with op.batch_alter_table(table) as t:
            t.drop_column("spare_code")
