"""Payslips: days of the month before the employee joined.

Revision ID: l9a4b5c6d7e8
Revises: n2e3d4c5f6a7
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "l9a4b5c6d7e8"
down_revision = "n2e3d4c5f6a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("payslips") as t:
        t.add_column(sa.Column("not_employed_days", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    with op.batch_alter_table("payslips") as t:
        t.drop_column("not_employed_days")
