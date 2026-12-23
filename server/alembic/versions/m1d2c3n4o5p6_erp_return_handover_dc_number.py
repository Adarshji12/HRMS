"""Return Detail and Handover to TRC: the Dispatch Detail's D.C Number on each entry.

Typing a D.C Number on either form fills the rest from the dispatch it names, so the number is kept on the entry
too: Handover to TRC then fills from the Return Detail that carried it.

Revision ID: m1d2c3n4o5p6
Revises: k8f3a4b5c6d7
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "m1d2c3n4o5p6"
down_revision = "k8f3a4b5c6d7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("erp_spare_returns", "erp_trc_handovers"):
        with op.batch_alter_table(table) as t:
            t.add_column(sa.Column("dc_number", sa.String(60), nullable=True))


def downgrade() -> None:
    for table in ("erp_spare_returns", "erp_trc_handovers"):
        with op.batch_alter_table(table) as t:
            t.drop_column("dc_number")
