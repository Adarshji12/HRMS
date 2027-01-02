"""Report times are shown on the company's clock, not in UTC.

A 14:58 punch in India used to read "09:28" under In on the Late/Early Log,
beside a Late By of 5h 28m that then looked impossible.
"""

from datetime import datetime, timezone

from app.services import report_builder as rb
from app.services import reports as agg

IST = agg.tz_for("Asia/Kolkata")


def test_a_utc_timestamp_reads_as_the_local_clock():
    assert rb._local_text("2027-01-02T09:28:14.971474", IST) == "2027-01-02T14:58:14"
    assert rb._local_text("2027-01-02T09:28:14+00:00", IST) == "2027-01-02T14:58:14"
    assert rb._local_text(datetime(2027, 1, 2, 9, 28, tzinfo=timezone.utc), IST) == "2027-01-02T14:58:00"


def test_late_evening_utc_moves_to_the_next_local_day():
    assert rb._local_text("2026-12-31T20:00:00", IST)[:10] == "2027-01-01"


def test_values_that_are_not_timestamps_are_left_alone():
    for value in ("2027-01-02", "14:30", "2026-12", "", None, 42, "not a time at all"):
        assert rb._local_text(value, IST) == value


def test_build_converts_time_and_date_columns(monkeypatch):
    def fake(db, f):
        return rb.Report("fake", "Fake", "", [rb.Column("at", "At", "time"), rb.Column("on", "On", "date"),
                                              rb.Column("note", "Note")],
                         [{"at": "2027-01-02T09:28:00", "on": "2026-12-31T20:00:00", "note": "2027-01-02T09:28:00"}])

    monkeypatch.setitem(rb.BUILDERS, "fake", fake)
    f = rb.Filters(org_id=None, start=None, end=None, tz_name="Asia/Kolkata", scope=None)
    row = rb.build(None, "fake", f).rows[0]
    assert row["at"] == "2027-01-02T14:58:00"
    assert row["on"][:10] == "2027-01-01"
    assert row["note"] == "2027-01-02T09:28:00"  # a text column is never touched
