"""ERP: a receipt or payment can settle bills; bills remember what has been settled

Revision ID: i9d5e7f2a4b6
Revises: h8c4d6e9f1a3
"""

import sqlalchemy as sa
from alembic import op

revision = "i9d5e7f2a4b6"
down_revision = "h8c4d6e9f1a3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_sale_bills") as batch:
        batch.add_column(sa.Column("amount_settled", sa.Numeric(14, 2), nullable=False, server_default="0"))
    op.create_table(
        "erp_voucher_allocations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("org_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("voucher_id", sa.Uuid(), sa.ForeignKey("erp_vouchers.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("doc_type", sa.String(12), nullable=False),
        sa.Column("doc_id", sa.Uuid(), nullable=False, index=True),
        sa.Column("doc_number", sa.String(40), nullable=True),
        sa.Column("amount", sa.Numeric(14, 2), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("erp_voucher_allocations")
    with op.batch_alter_table("erp_sale_bills") as batch:
        batch.drop_column("amount_settled")
