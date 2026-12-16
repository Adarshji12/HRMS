"""Form settings set by an administrator for the whole company.

Revision ID: s0e5f6a7b8c9
Revises: r9d4e5f6a7b8
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "s0e5f6a7b8c9"
down_revision = "r9d4e5f6a7b8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "form_settings",
        sa.Column("org_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("form_key", sa.String(80), primary_key=True),
        sa.Column("prefs", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("updated_by_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade() -> None:
    op.drop_table("form_settings")
