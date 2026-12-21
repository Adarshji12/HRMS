"""Helpdesk: a category can be confidential (grievances), kept from the raiser's manager.

Revision ID: d1e6f7a8b9c0
Revises: c0d5e6f7a8b9
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "d1e6f7a8b9c0"
down_revision = "c0d5e6f7a8b9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("helpdesk_categories") as t:
        t.add_column(sa.Column("is_confidential", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table("helpdesk_categories") as t:
        t.drop_column("is_confidential")
