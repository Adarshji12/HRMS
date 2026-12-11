"""Per-employee allowed attendance methods

Revision ID: l2d6e9f8a503
Revises: k1c5d8e7f492

Comma-separated subset of manual, site, biometric. NULL or empty means no restriction.
"""

import sqlalchemy as sa
from alembic import op

revision = "l2d6e9f8a503"
down_revision = "k1c5d8e7f492"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("employee_profiles") as batch:
        batch.add_column(sa.Column("attendance_methods", sa.String(length=60), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("employee_profiles") as batch:
        batch.drop_column("attendance_methods")
