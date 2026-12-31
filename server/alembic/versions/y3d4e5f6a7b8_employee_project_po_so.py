"""Employee profile: the project they are placed on, with its PO and SO numbers.

Revision ID: y3d4e5f6a7b8
Revises: x2c3d4e5f6a7
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "y3d4e5f6a7b8"
down_revision = "x2c3d4e5f6a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("employee_profiles") as t:
        t.add_column(sa.Column("project_id", sa.Uuid(), nullable=True))
        t.add_column(sa.Column("po_number", sa.String(length=60), nullable=True))
        t.add_column(sa.Column("so_number", sa.String(length=60), nullable=True))
        t.create_index("ix_employee_profiles_project_id", ["project_id"])
        t.create_foreign_key("fk_employee_profiles_project_id", "projects",
                             ["project_id"], ["id"], ondelete="SET NULL")


def downgrade() -> None:
    with op.batch_alter_table("employee_profiles") as t:
        t.drop_constraint("fk_employee_profiles_project_id", type_="foreignkey")
        t.drop_index("ix_employee_profiles_project_id")
        t.drop_column("so_number")
        t.drop_column("po_number")
        t.drop_column("project_id")
