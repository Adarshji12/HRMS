"""Master → Geography → Work Location: the list the employee form's Work location is picked from.

Filled with every company's city names to begin with.

Revision ID: w1b2c3d4e5f6
Revises: v0a1b2c3d4e5
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

import sqlalchemy as sa
from alembic import op

revision = "w1b2c3d4e5f6"
down_revision = "v0a1b2c3d4e5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "crm_work_locations",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("org_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("org_id", "name", name="uq_crm_work_locations_org_name"),
    )
    op.create_index("ix_crm_work_locations_org_id", "crm_work_locations", ["org_id"])

    bind = op.get_bind()
    cities = sa.table("crm_cities", sa.column("org_id", sa.Uuid()), sa.column("name", sa.String()))
    places = sa.table(
        "crm_work_locations",
        sa.column("id", sa.Uuid()), sa.column("org_id", sa.Uuid()), sa.column("name", sa.String()),
        sa.column("is_active", sa.Boolean()), sa.column("created_at", sa.DateTime(timezone=True)),
    )
    now = datetime.now(timezone.utc)
    seen: set[tuple[str, str]] = set()
    rows = []
    for org_id, name in bind.execute(sa.select(cities.c.org_id, cities.c.name).order_by(cities.c.name)):
        clean = " ".join((name or "").split())[:160]
        key = (str(org_id), clean.lower())
        if not clean or key in seen:
            continue
        seen.add(key)
        rows.append({"id": uuid.uuid4(), "org_id": org_id, "name": clean, "is_active": True,
                     "created_at": now})
    if rows:
        op.bulk_insert(places, rows)


def downgrade() -> None:
    op.drop_index("ix_crm_work_locations_org_id", table_name="crm_work_locations")
    op.drop_table("crm_work_locations")
