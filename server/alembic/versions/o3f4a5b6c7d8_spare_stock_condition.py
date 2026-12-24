"""Dispatch Master → Stock: whether a spare came in fresh or repaired, and how many times it was repaired.

Revision ID: o3f4a5b6c7d8
Revises: l9a4b5c6d7e8
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "o3f4a5b6c7d8"
down_revision = "l9a4b5c6d7e8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.add_column(sa.Column("stock_condition", sa.String(10), nullable=False, server_default="fresh"))
        t.add_column(sa.Column("repair_count", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.drop_column("repair_count")
        t.drop_column("stock_condition")
