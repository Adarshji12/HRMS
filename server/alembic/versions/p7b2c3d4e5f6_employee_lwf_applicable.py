"""Labour Welfare Fund applicability per employee

Revision ID: p7b2c3d4e5f6
Revises: o6a1b2c3d4e5

employee_profiles.lwf_applicable: True / False for this person; NULL follows the
company's LWF setting, so every existing employee keeps behaving as before.
"""

import sqlalchemy as sa
from alembic import op

revision = "p7b2c3d4e5f6"
down_revision = "o6a1b2c3d4e5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("employee_profiles") as batch:
        batch.add_column(sa.Column("lwf_applicable", sa.Boolean(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("employee_profiles") as batch:
        batch.drop_column("lwf_applicable")
