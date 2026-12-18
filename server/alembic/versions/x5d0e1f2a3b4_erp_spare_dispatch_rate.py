"""Dispatch Master → Stock: a rate for each spare.

Revision ID: x5d0e1f2a3b4
Revises: w4c9d0e1f2a3
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "x5d0e1f2a3b4"
down_revision = "w4c9d0e1f2a3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.add_column(sa.Column("rate", sa.Numeric(14, 2), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.drop_column("rate")
