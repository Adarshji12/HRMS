"""Dispatch Master: a category list for stock spares, and the category on each stock entry.

Revision ID: p4a5b6c7d8e9
Revises: p4r5c6h7l8n9
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "p4a5b6c7d8e9"
down_revision = "p4r5c6h7l8n9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "crm_spare_categories",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("org_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("org_id", "name", name="uq_crm_spare_categories_org_name"),
    )
    op.create_index("ix_crm_spare_categories_org_id", "crm_spare_categories", ["org_id"])
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.add_column(sa.Column("category", sa.String(80), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.drop_column("category")
    op.drop_index("ix_crm_spare_categories_org_id", table_name="crm_spare_categories")
    op.drop_table("crm_spare_categories")
