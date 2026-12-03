"""Assets: a plain-text user name

Revision ID: l2a8b0c5d7e9
Revises: k1f7a9b4c6d8
"""

import sqlalchemy as sa
from alembic import op

revision = "l2a8b0c5d7e9"
down_revision = "k1f7a9b4c6d8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("assets") as batch:
        batch.add_column(sa.Column("user_name", sa.String(160), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("assets") as batch:
        batch.drop_column("user_name")
