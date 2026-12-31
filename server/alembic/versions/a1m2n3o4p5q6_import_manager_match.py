"""HR settings: how the employee import reads the Reporting manager column.

Revision ID: a1m2n3o4p5q6
Revises: y3d4e5f6a7b8
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "a1m2n3o4p5q6"
down_revision = "y3d4e5f6a7b8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("hr_settings") as t:
        t.add_column(sa.Column("import_manager_match", sa.String(length=8),
                               nullable=False, server_default="auto"))


def downgrade() -> None:
    with op.batch_alter_table("hr_settings") as t:
        t.drop_column("import_manager_match")
