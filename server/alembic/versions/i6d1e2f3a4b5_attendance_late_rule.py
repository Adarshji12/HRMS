"""Attendance late rule: free lates per month, penalty, leave type; and the monthly deductions.

Revision ID: i6d1e2f3a4b5
Revises: h5c0d1e2f3a4
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "i6d1e2f3a4b5"
down_revision = "h5c0d1e2f3a4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("attendance_settings") as t:
        t.add_column(sa.Column("late_rule_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
        t.add_column(sa.Column("late_free_per_month", sa.Integer(), nullable=False, server_default="5"))
        t.add_column(sa.Column("late_penalty_milli_days", sa.Integer(), nullable=False, server_default="500"))
        t.add_column(sa.Column("late_leave_type_id", sa.Uuid(), nullable=True))
        t.create_foreign_key(
            "fk_attendance_settings_late_leave_type", "leave_types", ["late_leave_type_id"], ["id"],
            ondelete="SET NULL",
        )

    op.create_table(
        "late_deductions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("org_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("month", sa.Integer(), nullable=False),
        sa.Column("late_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("free_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("penalty_milli_days", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("leave_type_id", sa.Uuid(), sa.ForeignKey("leave_types.id", ondelete="SET NULL"), nullable=True),
        sa.Column("leave_year", sa.Integer(), nullable=True),
        sa.Column("from_leave_milli_days", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("lop_milli_days", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("org_id", "user_id", "year", "month", name="uq_late_deductions_user_month"),
    )
    op.create_index("ix_late_deductions_org_id", "late_deductions", ["org_id"])
    op.create_index("ix_late_deductions_user_id", "late_deductions", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_late_deductions_user_id", table_name="late_deductions")
    op.drop_index("ix_late_deductions_org_id", table_name="late_deductions")
    op.drop_table("late_deductions")
    with op.batch_alter_table("attendance_settings") as t:
        t.drop_constraint("fk_attendance_settings_late_leave_type", type_="foreignkey")
        t.drop_column("late_leave_type_id")
        t.drop_column("late_penalty_milli_days")
        t.drop_column("late_free_per_month")
        t.drop_column("late_rule_enabled")
