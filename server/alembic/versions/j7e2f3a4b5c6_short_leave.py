"""Short leave: the policy on leave_settings, and the applications.

Revision ID: j7e2f3a4b5c6
Revises: i6d1e2f3a4b5
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "j7e2f3a4b5c6"
down_revision = "i6d1e2f3a4b5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("leave_settings") as t:
        t.add_column(sa.Column("short_leave_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
        t.add_column(sa.Column("short_leave_per_month", sa.Integer(), nullable=False, server_default="2"))
        t.add_column(sa.Column("short_leave_minutes", sa.Integer(), nullable=False, server_default="120"))

    op.create_table(
        "short_leaves",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("org_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("minutes", sa.Integer(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("status", sa.String(12), nullable=False, server_default="pending"),
        sa.Column("decided_by_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_short_leaves_org_id", "short_leaves", ["org_id"])
    op.create_index("ix_short_leaves_user_id", "short_leaves", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_short_leaves_user_id", table_name="short_leaves")
    op.drop_index("ix_short_leaves_org_id", table_name="short_leaves")
    op.drop_table("short_leaves")
    with op.batch_alter_table("leave_settings") as t:
        t.drop_column("short_leave_minutes")
        t.drop_column("short_leave_per_month")
        t.drop_column("short_leave_enabled")
