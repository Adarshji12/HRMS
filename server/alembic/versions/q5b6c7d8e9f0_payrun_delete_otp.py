"""Payroll: an OTP before a pay run is deleted, and the email it is sent to.

Revision ID: q5b6c7d8e9f0
Revises: p4a5b6c7d8e9
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "q5b6c7d8e9f0"
down_revision = "p4a5b6c7d8e9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("hr_settings") as t:
        t.add_column(sa.Column("payrun_delete_otp_email", sa.String(255), nullable=True))
    op.create_table(
        "pay_run_delete_otps",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("org_id", sa.Uuid(), nullable=False),
        sa.Column("run_id", sa.Uuid(), nullable=False),
        sa.Column("requested_by", sa.Uuid(), nullable=False),
        sa.Column("code_hash", sa.String(64), nullable=False),
        sa.Column("mode", sa.String(10), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["run_id"], ["pay_runs.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["requested_by"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_pay_run_delete_otps_org_id", "pay_run_delete_otps", ["org_id"])
    op.create_index("ix_pay_run_delete_otps_run_id", "pay_run_delete_otps", ["run_id"])


def downgrade() -> None:
    op.drop_index("ix_pay_run_delete_otps_run_id", table_name="pay_run_delete_otps")
    op.drop_index("ix_pay_run_delete_otps_org_id", table_name="pay_run_delete_otps")
    op.drop_table("pay_run_delete_otps")
    with op.batch_alter_table("hr_settings") as t:
        t.drop_column("payrun_delete_otp_email")
