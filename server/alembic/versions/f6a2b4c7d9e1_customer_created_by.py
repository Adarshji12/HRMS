"""CRM: a customer remembers who entered it

Revision ID: f6a2b4c7d9e1
Revises: e5f1a3b6c8d0
"""

import sqlalchemy as sa
from alembic import op

revision = "f6a2b4c7d9e1"
down_revision = "e5f1a3b6c8d0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("crm_customers") as batch:
        batch.add_column(sa.Column("created_by", sa.Uuid(), nullable=True))
        batch.create_foreign_key("fk_crm_customers_created_by", "users", ["created_by"], ["id"], ondelete="SET NULL")


def downgrade() -> None:
    with op.batch_alter_table("crm_customers") as batch:
        batch.drop_constraint("fk_crm_customers_created_by", type_="foreignkey")
        batch.drop_column("created_by")
