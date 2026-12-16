"""Lead status permission: who may move a lead into a status.

Revision ID: r9d4e5f6a7b8
Revises: q8c3d4e5f6a7
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "r9d4e5f6a7b8"
down_revision = "q8c3d4e5f6a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("crm_lead_statuses") as batch:
        batch.add_column(sa.Column("restricted", sa.Boolean(), nullable=False, server_default=sa.false()))
        batch.add_column(sa.Column("allowed_role_ids", sa.JSON(), nullable=False, server_default="[]"))
        batch.add_column(sa.Column("allowed_user_ids", sa.JSON(), nullable=False, server_default="[]"))


def downgrade() -> None:
    with op.batch_alter_table("crm_lead_statuses") as batch:
        batch.drop_column("allowed_user_ids")
        batch.drop_column("allowed_role_ids")
        batch.drop_column("restricted")
