"""Shift: Flexi — never late or early out, only the hours worked decide the day.

Revision ID: x2c3d4e5f6a7
Revises: w1b2c3d4e5f6
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "x2c3d4e5f6a7"
down_revision = "w1b2c3d4e5f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("shifts") as t:
        t.add_column(sa.Column("is_flexi", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table("shifts") as t:
        t.drop_column("is_flexi")
