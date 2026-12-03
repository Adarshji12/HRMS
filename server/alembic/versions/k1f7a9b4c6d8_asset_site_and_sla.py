"""Assets: SLA text and the site (pincode, city, state, address)

Revision ID: k1f7a9b4c6d8
Revises: j0e6f8a3b5c7
"""

import sqlalchemy as sa
from alembic import op

revision = "k1f7a9b4c6d8"
down_revision = "j0e6f8a3b5c7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("assets") as batch:
        batch.add_column(sa.Column("sla", sa.String(500), nullable=True))
        batch.add_column(sa.Column("pincode", sa.String(20), nullable=True))
        batch.add_column(sa.Column("city", sa.String(120), nullable=True))
        batch.add_column(sa.Column("state", sa.String(120), nullable=True))
        batch.add_column(sa.Column("address", sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("assets") as batch:
        for name in ("address", "state", "city", "pincode", "sla"):
            batch.drop_column(name)
