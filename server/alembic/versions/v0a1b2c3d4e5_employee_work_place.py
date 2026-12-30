"""Employee profile: Work location — where the person actually works, apart from the attendance branch.

Revision ID: v0a1b2c3d4e5
Revises: u9f0a1b2c3d4
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "v0a1b2c3d4e5"
down_revision = "u9f0a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("employee_profiles") as t:
        t.add_column(sa.Column("work_place", sa.String(length=160), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("employee_profiles") as t:
        t.drop_column("work_place")
