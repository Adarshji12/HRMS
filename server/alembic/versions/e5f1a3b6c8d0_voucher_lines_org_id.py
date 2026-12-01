"""ERP: voucher lines carry their organisation, like every other tenant table

Revision ID: e5f1a3b6c8d0
Revises: d4e0f2a5b7c9
"""

import sqlalchemy as sa
from alembic import op

revision = "e5f1a3b6c8d0"
down_revision = "d4e0f2a5b7c9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_voucher_lines") as batch:
        batch.add_column(sa.Column("org_id", sa.Uuid(), nullable=True))
    op.execute("UPDATE erp_voucher_lines SET org_id = (SELECT org_id FROM erp_vouchers WHERE erp_vouchers.id = erp_voucher_lines.voucher_id)")
    with op.batch_alter_table("erp_voucher_lines") as batch:
        batch.alter_column("org_id", existing_type=sa.Uuid(), nullable=False)
        batch.create_foreign_key("fk_erp_voucher_lines_org", "organizations", ["org_id"], ["id"], ondelete="CASCADE")
        batch.create_index("ix_erp_voucher_lines_org_id", ["org_id"])


def downgrade() -> None:
    with op.batch_alter_table("erp_voucher_lines") as batch:
        batch.drop_index("ix_erp_voucher_lines_org_id")
        batch.drop_constraint("fk_erp_voucher_lines_org", type_="foreignkey")
        batch.drop_column("org_id")
