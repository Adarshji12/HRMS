"""Employee categories with their own ID series

Revision ID: q8c3d4e5f6a7
Revises: p7b2c3d4e5f6

employee_categories: Project / Non-project / Intern / Full-time and any the
company adds, each with its own prefix and counter. Seeded per organisation on
first read by the service, not here.

users.employee_category_id: NULL for everybody who exists today, so no code
changes and nothing is re-numbered.
"""

import sqlalchemy as sa
from alembic import op

revision = "q8c3d4e5f6a7"
down_revision = "p7b2c3d4e5f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "employee_categories",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("org_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(60), nullable=False),
        sa.Column("prefix", sa.String(12), nullable=False, server_default=""),
        sa.Column("separator", sa.String(3), nullable=False, server_default="-"),
        sa.Column("digits", sa.Integer(), nullable=False, server_default="4"),
        sa.Column("next_number", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("is_default", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"], name="fk_employee_categories_org_id_organizations", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_employee_categories"),
        sa.UniqueConstraint("org_id", "name", name="uq_employee_categories_org_name"),
    )
    op.create_index("ix_employee_categories_org_id", "employee_categories", ["org_id"])
    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("employee_category_id", sa.Uuid(), nullable=True))
        batch.create_foreign_key(
            "fk_users_employee_category_id_employee_categories",
            "employee_categories", ["employee_category_id"], ["id"], ondelete="SET NULL",
        )


def downgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.drop_constraint("fk_users_employee_category_id_employee_categories", type_="foreignkey")
        batch.drop_column("employee_category_id")
    op.drop_index("ix_employee_categories_org_id", table_name="employee_categories")
    op.drop_table("employee_categories")
