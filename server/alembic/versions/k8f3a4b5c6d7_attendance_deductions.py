"""Attendance deductions: absent, half day and missing check-out, booked at payroll.

Revision ID: k8f3a4b5c6d7
Revises: j7e2f3a4b5c6
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "k8f3a4b5c6d7"
down_revision = "j7e2f3a4b5c6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("attendance_settings") as t:
        t.add_column(sa.Column("absence_deduction_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
        t.add_column(sa.Column("half_day_leave_type_id", sa.Uuid(), nullable=True))
        t.add_column(sa.Column("missing_punch_as", sa.String(10), nullable=False, server_default="half_day"))
        t.create_foreign_key(
            "fk_attendance_settings_half_day_leave_type", "leave_types", ["half_day_leave_type_id"], ["id"],
            ondelete="SET NULL",
        )

    op.create_table(
        "attendance_deductions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("org_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("month", sa.Integer(), nullable=False),
        sa.Column("absent_days", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("half_days", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("missing_punch_days", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("penalty_milli_days", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("leave_type_id", sa.Uuid(), sa.ForeignKey("leave_types.id", ondelete="SET NULL"), nullable=True),
        sa.Column("leave_year", sa.Integer(), nullable=True),
        sa.Column("from_leave_milli_days", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("lop_milli_days", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("org_id", "user_id", "year", "month", name="uq_attendance_deductions_user_month"),
    )
    op.create_index("ix_attendance_deductions_org_id", "attendance_deductions", ["org_id"])
    op.create_index("ix_attendance_deductions_user_id", "attendance_deductions", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_attendance_deductions_user_id", table_name="attendance_deductions")
    op.drop_index("ix_attendance_deductions_org_id", table_name="attendance_deductions")
    op.drop_table("attendance_deductions")
    with op.batch_alter_table("attendance_settings") as t:
        t.drop_constraint("fk_attendance_settings_half_day_leave_type", type_="foreignkey")
        t.drop_column("missing_punch_as")
        t.drop_column("half_day_leave_type_id")
        t.drop_column("absence_deduction_enabled")
