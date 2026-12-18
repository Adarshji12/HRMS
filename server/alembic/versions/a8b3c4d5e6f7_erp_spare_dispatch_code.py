"""Dispatch Master → Stock: a spare code for each spare.

Revision ID: a8b3c4d5e6f7
Revises: z7f2a3b4c5d6
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "a8b3c4d5e6f7"
down_revision = "z7f2a3b4c5d6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.add_column(sa.Column("spare_code", sa.String(60), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.drop_column("spare_code")
