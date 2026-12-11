"""Site / Geofencing attendance method switch

Revision ID: k1c5d8e7f492
Revises: a7b1c9d2e5f3

Off until an administrator switches it on under Attendance Settings -> Methods.
"""

import sqlalchemy as sa
from alembic import op

revision = "k1c5d8e7f492"
down_revision = "a7b1c9d2e5f3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("attendance_settings") as batch:
        batch.add_column(sa.Column("site_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table("attendance_settings") as batch:
        batch.drop_column("site_enabled")
