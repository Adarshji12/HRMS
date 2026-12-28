"""Return Detail: a status for the pick-up — Ready to collect / Collected.

Revision ID: t8e9f0a1b2c3
Revises: s7d8e9f0a1b2
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "t8e9f0a1b2c3"
down_revision = "s7d8e9f0a1b2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_spare_returns") as t:
        t.add_column(sa.Column("collect_status", sa.String(20), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("erp_spare_returns") as t:
        t.drop_column("collect_status")
