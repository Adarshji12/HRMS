"""Spare dispatches: keep Master → Stock entries apart from Dispatch Detail entries.

Revision ID: y6e1f2a3b4c5
Revises: x5d0e1f2a3b4
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "y6e1f2a3b4c5"
down_revision = "x5d0e1f2a3b4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.add_column(sa.Column("kind", sa.String(10), nullable=False, server_default="stock"))


def downgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.drop_column("kind")
