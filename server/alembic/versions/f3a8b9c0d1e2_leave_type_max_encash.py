"""Leave types: the most days paid out at exit (0 = the whole balance).

Revision ID: f3a8b9c0d1e2
Revises: e2f7a8b9c0d1
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "f3a8b9c0d1e2"
down_revision = "e2f7a8b9c0d1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("leave_types") as t:
        t.add_column(sa.Column("max_encash_milli_days", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    with op.batch_alter_table("leave_types") as t:
        t.drop_column("max_encash_milli_days")
