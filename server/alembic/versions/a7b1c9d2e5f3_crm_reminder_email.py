"""CRM reminders go out by email: recipient email, optional mobile

Revision ID: a7b1c9d2e5f3
Revises: n4c0d2e7f9ab
"""

import sqlalchemy as sa
from alembic import op

revision = "a7b1c9d2e5f3"
down_revision = "n4c0d2e7f9ab"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("crm_reminder_recipients") as batch:
        batch.add_column(sa.Column("email", sa.String(length=254), nullable=True))
        batch.alter_column("mobile", existing_type=sa.String(length=24), nullable=True)


def downgrade() -> None:
    with op.batch_alter_table("crm_reminder_recipients") as batch:
        batch.alter_column("mobile", existing_type=sa.String(length=24), nullable=False)
        batch.drop_column("email")
