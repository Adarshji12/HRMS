"""Sale bill document type: room for "purchase_return" (15 characters)

Revision ID: n4c0d2e7f9ab
Revises: m3b9c1d6e8fa
"""

import sqlalchemy as sa
from alembic import op

revision = "n4c0d2e7f9ab"
down_revision = "m3b9c1d6e8fa"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_sale_bills") as batch:
        batch.alter_column("doc_type", existing_type=sa.String(length=12), type_=sa.String(length=24), existing_nullable=False)


def downgrade() -> None:
    pass
