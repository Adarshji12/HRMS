"""Helpdesk incidents: equipment (serial number, make, model, asset type) and a plain-text SLA

Revision ID: j0e6f8a3b5c7
Revises: i9d5e7f2a4b6
"""

import sqlalchemy as sa
from alembic import op

revision = "j0e6f8a3b5c7"
down_revision = "i9d5e7f2a4b6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("helpdesk_tickets") as batch:
        batch.add_column(sa.Column("serial_number", sa.String(120), nullable=True))
        batch.add_column(sa.Column("make", sa.String(120), nullable=True))
        batch.add_column(sa.Column("model_name", sa.String(120), nullable=True))
        batch.add_column(sa.Column("asset_type", sa.String(120), nullable=True))
        batch.add_column(sa.Column("sla", sa.String(500), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("helpdesk_tickets") as batch:
        for name in ("sla", "asset_type", "model_name", "make", "serial_number"):
            batch.drop_column(name)
