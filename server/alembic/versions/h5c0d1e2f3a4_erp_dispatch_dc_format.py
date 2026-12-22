"""Dispatch Settings: the D.C number format, kept on the company's ERP settings.

Revision ID: h5c0d1e2f3a4
Revises: g4b9c0d1e2f3
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "h5c0d1e2f3a4"
down_revision = "g4b9c0d1e2f3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_settings") as t:
        t.add_column(sa.Column("dc_format", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("erp_settings") as t:
        t.drop_column("dc_format")
