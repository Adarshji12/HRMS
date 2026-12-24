"""Return Detail: the pick-up challan is the dispatch's D.C number.

Existing returns get the two filled the same: a return with only one of them gets it
copied to the other; one with neither takes the D.C number of the newest dispatch with its
RMA No, else its Incident ID. Data only; nothing is dropped, so downgrade does nothing.

Revision ID: p4r5c6h7l8n9
Revises: o3f4a5b6c7d8
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "p4r5c6h7l8n9"
down_revision = "o3f4a5b6c7d8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    returns = bind.execute(sa.text(
        "SELECT id, org_id, pickup_challan, dc_number, rma_no, incident_id FROM erp_spare_returns"
    )).mappings().all()
    for r in returns:
        dc = r["pickup_challan"] or r["dc_number"]
        for column in ("rma_no", "incident_id"):
            if dc or not (r[column] or "").strip():
                continue
            dc = bind.execute(sa.text(
                f"SELECT dc_number FROM erp_spare_dispatches WHERE org_id = :org AND kind = 'dispatch' "
                f"AND dc_number IS NOT NULL AND lower({column}) = :v ORDER BY created_at DESC LIMIT 1"
            ), {"org": r["org_id"], "v": r[column].strip().lower()}).scalar()
        if dc and (r["pickup_challan"] != dc or r["dc_number"] != dc[:60]):
            bind.execute(sa.text("UPDATE erp_spare_returns SET pickup_challan = :p, dc_number = :d WHERE id = :id"),
                         {"p": dc, "d": dc[:60], "id": r["id"]})


def downgrade() -> None:
    pass
