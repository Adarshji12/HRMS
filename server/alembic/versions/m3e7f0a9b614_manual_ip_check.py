"""Manual punches restricted to a registered Wi-Fi / IP address

Revision ID: m3e7f0a9b614
Revises: l2d6e9f8a503

attendance_settings.manual_ip_enabled: the company-wide switch (off by default).
employee_profiles.allowed_ips: comma-separated addresses or CIDR ranges the person may punch from.
"""

import sqlalchemy as sa
from alembic import op

revision = "m3e7f0a9b614"
down_revision = "l2d6e9f8a503"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("attendance_settings") as batch:
        batch.add_column(sa.Column("manual_ip_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
    with op.batch_alter_table("employee_profiles") as batch:
        batch.add_column(sa.Column("allowed_ips", sa.String(length=200), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("employee_profiles") as batch:
        batch.drop_column("allowed_ips")
    with op.batch_alter_table("attendance_settings") as batch:
        batch.drop_column("manual_ip_enabled")
