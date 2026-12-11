"""Selfie on punch-in, switched on per branch

Revision ID: n4f8a1b0c725
Revises: m3e7f0a9b614

branches.selfie_required: people placed on the branch must take a selfie to punch in.
attendance_records.check_in_selfie: where that photo is kept (a path under the storage folder).
"""

import sqlalchemy as sa
from alembic import op

revision = "n4f8a1b0c725"
down_revision = "m3e7f0a9b614"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("branches") as batch:
        batch.add_column(sa.Column("selfie_required", sa.Boolean(), nullable=False, server_default=sa.false()))
    with op.batch_alter_table("attendance_records") as batch:
        batch.add_column(sa.Column("check_in_selfie", sa.String(length=300), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("attendance_records") as batch:
        batch.drop_column("check_in_selfie")
    with op.batch_alter_table("branches") as batch:
        batch.drop_column("selfie_required")
