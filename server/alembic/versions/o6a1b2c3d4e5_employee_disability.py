"""Disability status and type on the employee record

Revision ID: o6a1b2c3d4e5
Revises: n4f8a1b0c725

employee_profiles.disability_status: "yes" / "no", empty when not asked.
employee_profiles.disability_type: what the disability is, when the status is "yes".
"""

import sqlalchemy as sa
from alembic import op

revision = "o6a1b2c3d4e5"
down_revision = "n4f8a1b0c725"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("employee_profiles") as batch:
        batch.add_column(sa.Column("disability_status", sa.String(length=8), nullable=True))
        batch.add_column(sa.Column("disability_type", sa.String(length=120), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("employee_profiles") as batch:
        batch.drop_column("disability_type")
        batch.drop_column("disability_status")
