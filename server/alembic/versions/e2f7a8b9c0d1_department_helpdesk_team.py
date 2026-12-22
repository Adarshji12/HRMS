"""Departments: a department can be the helpdesk engineers' team.

Revision ID: e2f7a8b9c0d1
Revises: d1e6f7a8b9c0
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "e2f7a8b9c0d1"
down_revision = "d1e6f7a8b9c0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("departments") as t:
        t.add_column(sa.Column("is_helpdesk_team", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table("departments") as t:
        t.drop_column("is_helpdesk_team")
