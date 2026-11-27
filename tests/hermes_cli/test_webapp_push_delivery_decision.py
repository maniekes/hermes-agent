"""Read the committed decision through the actual authenticated Webapp."""
import pytest

from hermes_cli import browser_credential
from tests.hermes_cli.test_webapp_push import DESKTOP, PATH, PHONE, _headers
from tests.hermes_cli.test_webapp_gated_sign_out import _sign_in_with_oauth
from tests.hermes_cli.test_webapp_push_d1 import admit, settle
from tests.hermes_cli.test_webapp_push_lifecycle import _act, _enroll, credentials, endpoint, fixture, gated

ROUTE = PATH + "/delivery-decision"
DENIED = {"scheduled": False}


def _read(browser, sid, event, *, device=PHONE, profile="beta", headers=None):
    return browser.get(ROUTE, params={"profile": profile, "session": sid, "admission": event},
                       headers=_headers(device) if headers is None else headers)


def _snapshot(*databases):
    snapshots = []
    for db in databases:
        with db._read_ctx() as conn:
            snapshots.append(tuple(conn.iterdump()))
    return snapshots


@pytest.mark.parametrize("outcome", ["completed", "failed"])
def test_committed_decision_is_read_only_and_recipient_scoped(fixture, endpoint, monkeypatch, outcome):
    browser, authority = fixture.browser, fixture.beta
    assert _enroll(browser, endpoint, profile="beta").status_code == 200
    second = {**endpoint, "endpoint": endpoint["endpoint"] + "-desktop"}
    assert _enroll(browser, second, device=DESKTOP, profile="beta").status_code == 200
    started, sid = admit(fixture, monkeypatch)
    event = started["admission_id"]
    assert _read(browser, sid, event).json() == DENIED

    settle(authority, started, outcome)
    snapshot_before = _snapshot(fixture.default.db, authority.db)
    for _ in range(2):
        value = _read(browser, sid, event, headers={
            "X-Hermes-Push-Installation": PHONE, "Sec-Fetch-Site": "same-origin",
        })
        assert value.status_code == 200 and value.json() == {"scheduled": True}
        assert value.headers["cache-control"] == "no-store"
        assert "set-cookie" not in value.headers
    for response in (
        _read(browser, sid, event, device=DESKTOP), _read(browser, sid, event, profile="default"),
        _read(browser, sid, event, profile="missing"), _read(browser, "other-session", event),
        _read(browser, sid, "f" * 32),
    ):
        assert response.status_code == 200 and response.json() == DENIED
        assert response.headers["cache-control"] == "no-store"
    with authority.db._read_ctx() as conn:
        assert conn.execute("SELECT attempts FROM web_push_outbox WHERE id=?", (event,)).fetchone()[0] == 0
    assert _snapshot(fixture.default.db, authority.db) == snapshot_before
    assert not fixture.sends


def test_rollback_restart_and_legacy_bound_rows(fixture, endpoint, monkeypatch):
    browser, authority = fixture.browser, fixture.beta
    assert _enroll(browser, endpoint, profile="beta").status_code == 200
    started, sid = admit(fixture, monkeypatch)
    event = started["admission_id"]
    from persistence.sqlite.gateway import _web_push_store

    write = _web_push_store.settled

    def fail_after_enqueue(*args):
        write(*args)
        raise RuntimeError("synthetic rollback")

    with monkeypatch.context() as fault:
        fault.setattr(_web_push_store, "settled", fail_after_enqueue)
        with pytest.raises(RuntimeError, match="synthetic rollback"):
            settle(authority, started, "completed")
    assert _read(browser, sid, event).json() == DENIED
    with authority.db._read_ctx() as conn:
        assert tuple(conn.execute("SELECT session_id, expires_at FROM web_push_outbox WHERE id=?",
                                  (event,)).fetchone()) == (None, None)
    # A legacy unplanned row with activity bookkeeping still is not a decision.
    authority.db._execute_write(lambda conn: conn.execute(
        "UPDATE web_push_outbox SET attempts=1, due_at=1 WHERE id=?", (event,)))
    assert _read(browser, sid, event).json() == DENIED
    settle(authority, started, "completed")

    authority.db.reopen()
    assert _read(browser, sid, event).json() == {"scheduled": True}
    assert _act(browser, "test", "beta").json() == {"applied": True}
    with authority.db._read_ctx() as conn:
        test_id = conn.execute("SELECT id FROM web_push_outbox WHERE session_id IS NULL").fetchone()[0]
    assert _read(browser, sid, test_id).json() == DENIED
    assert not fixture.sends


def test_current_authority_and_request_shape(fixture, gated, endpoint, monkeypatch):
    browser, authority, push = fixture.browser, fixture.beta, fixture.runner.web_push
    assert _enroll(browser, endpoint, profile="beta").status_code == 200
    started, sid = admit(fixture, monkeypatch)
    event = started["admission_id"]
    settle(authority, started, "completed")
    query = {"profile": "beta", "session": sid, "admission": event}
    assert _read(gated.browser(), sid, event).status_code == 401
    assert browser.get(ROUTE, params=query, headers={"Sec-Fetch-Site": "same-origin"}).status_code == 400
    for key, value in query.items():
        assert browser.get(ROUTE, params=list(query.items()) + [(key, value)],
                           headers=_headers(PHONE)).status_code == 400
    other_owner = gated.browser()
    _sign_in_with_oauth(other_owner)
    response = _read(other_owner, sid, event)
    assert response.status_code == 200 and response.json() == DENIED
    assert browser.get(ROUTE, params={**query, "admission": "malformed"}, headers=_headers(PHONE)).status_code == 400
    assert _read(browser, sid, event, headers=_headers(PHONE, "https://other.example")).status_code == 403
    assert _read(browser, sid, event, headers={
        "X-Hermes-Push-Installation": PHONE, "Sec-Fetch-Site": "cross-site",
    }).status_code == 403

    # The login fence is checked again after a successful profile read.
    with monkeypatch.context() as stale:
        stale.setattr(browser_credential, "is_current", lambda login: False)
        from gateway.web_push.delivery import installation_digest

        device = installation_digest(PHONE)
        with authority.db._read_ctx() as conn:
            row = conn.execute("SELECT owner, login FROM web_push_subscriptions WHERE device=?", (device,)).fetchone()
        assert not push.delivery_decision(authority, device, row["owner"], row["login"], event, sid)
    assert _read(browser, sid, event).json() == {"scheduled": True}

    assert _act(browser, "disable", "beta").json() == {"applied": True}
    assert _read(browser, sid, event).json() == DENIED
    assert _enroll(browser, endpoint, profile="beta").status_code == 200
    assert _read(browser, sid, event).json() == DENIED
    assert not fixture.sends


def test_grant_may_be_revoked_while_the_profile_is_read(fixture, endpoint, monkeypatch):
    from persistence.sqlite.gateway.web_push import SQLiteWebPushRepository

    browser, authority = fixture.browser, fixture.beta
    assert _enroll(browser, endpoint, profile="beta").status_code == 200
    started, sid = admit(fixture, monkeypatch)
    event = started["admission_id"]
    settle(authority, started, "completed")
    assert _read(browser, sid, event).json() == {"scheduled": True}
    read_decision = SQLiteWebPushRepository.delivery_decision

    def read_then_revoke(self, target, *args):
        confirmed = read_decision(self, target, *args)
        assert confirmed
        # The profile DB can still hold its valid old version when the control grant changes.
        assert fixture.default.db.web_push.revoke_profile(target.device, target.owner, target.login, "beta") == 1
        return confirmed

    with monkeypatch.context() as race:
        race.setattr(SQLiteWebPushRepository, "delivery_decision", read_then_revoke)
        assert _read(browser, sid, event).json() == DENIED
    assert _read(browser, sid, event).json() == DENIED
    assert not fixture.sends
