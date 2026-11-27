"""The public profile-bound Web Push repository and its typed authority integration."""

from dataclasses import replace
import time

import pytest

from persistence import AuthorityRefusal, FenceStale, StaleFenceKind
from persistence.authority.runtime import parse_mutation
from persistence.conversation.sessions import NewSession
from persistence.gateway.web_push import PushAdmissionTarget, PushEnrollment

_OWNER = "uid:101"
_SESSION = "synthetic-chat"


def _chat(store, session=_SESSION):
    store.sessions.create(NewSession(session_id=session, source="telegram", user_id=_OWNER,
                                     chat_id="synthetic", session_key="agent:main:telegram:dm:synthetic"))


def _enrollment():
    return PushEnrollment("phone", "login-subject", "login", "vapid", "endpoint-hash", "material",
                          b"synthetic-sealed", time.time())


def _install(store, epoch):
    enrollment = _enrollment()
    grant = store.web_push.enroll(enrollment, store.owner_profile, epoch, lambda: True)
    assert grant == 0
    assert store.web_push.grants(enrollment.device, store.owner_profile) == ((enrollment.owner, 0, enrollment.login), 0)
    target = PushAdmissionTarget(enrollment.device, enrollment.owner, enrollment.login, enrollment.vapid, grant, "")
    return replace(target, version=store.web_push.active(target)["version"])


def _mutate(store, epoch, mode, revision, request):
    return store.runtime.mutate(epoch, principal_id=_OWNER, session_id=_SESSION, request_id=request,
                                expected_revision=revision, command=parse_mutation("response_ready", {"mode": mode}),
                                owner=None)


def test_response_ready_dispatch_is_receipted_and_fenced(backend, scope_a, scope_b):
    store = backend.open(scope_a)
    sibling = backend.open(scope_b)
    _chat(store)
    _chat(sibling)
    epoch = store.runtime.begin_epoch(instance_id="response-ready")
    assert store.web_push.policy(_SESSION) == {"mode": "inherit", "default": "off", "effective": "off", "revision": 0}
    outcome = _mutate(store, epoch, "on", 0, "enable")
    assert outcome.result["response_ready_policy"] == {"mode": "on", "default": "off", "effective": "on"}
    assert outcome.result["revision"] == 1
    replay = _mutate(store, epoch, "on", 0, "enable")
    assert replay.replayed and replay.result == outcome.result
    with pytest.raises(FenceStale) as stale:
        _mutate(store, epoch, "off", 0, "stale")
    assert stale.value.kind is StaleFenceKind.REVISION_CONFLICT
    assert not store.runtime.has_mutation_receipt(_OWNER, _SESSION, "stale")
    assert store.web_push.change_profile_default(epoch, True, 0, lambda: None) == {"enabled": True, "revision": 1}
    _mutate(store, epoch, "inherit", 1, "inherit")
    assert store.web_push.policy(_SESSION) == {"mode": "inherit", "default": "on", "effective": "on", "revision": 2}
    assert sibling.web_push.policy(_SESSION) == {"mode": "inherit", "default": "off", "effective": "off", "revision": 0}


def test_enrollment_refusal_leaves_control_grant_unchanged_and_profile_revoke_retires_version(backend, scope_a, scope_b):
    store = backend.open(scope_a)
    profile = store.owner_profile
    epoch = store.runtime.begin_epoch(instance_id="enrollment")
    assert store.web_push.enroll(_enrollment(), profile, epoch, lambda: True, lambda *_: None) is None
    assert store.web_push.grants("phone", profile) == ((None, 0, None), 0)
    target = _install(store, epoch)
    assert store.web_push.set_preview(store.web_push.active(target), True) is True
    assert store.web_push.enroll(_enrollment(), profile, epoch, lambda: True) == 0
    assert bool(store.web_push.active(target)["preview"]) is True
    assert backend.open(scope_b).web_push.active(target) is None
    assert store.web_push.revoke_profile("phone", "another", "login", profile) is None
    fence = store.web_push.revoke_profile("phone", target.owner, target.login, profile)
    assert fence == 1 and store.web_push.revoke("phone", target.owner, target.login, fence)
    assert store.web_push.active(target) is None
    assert store.web_push.test_delivery(target, time.time()) == "inactive"
    assert store.web_push.enroll(_enrollment(), profile, epoch, lambda: True) == 0
    current = store.web_push.active(target)
    assert current["version"] != target.version and current["profile_grant"] == fence
    assert store.web_push.test_delivery(replace(target, version=current["version"]), time.time()) == "queued"


def test_failed_bound_turn_has_safe_preview_and_off_cancels_pending_row(backend, scope_a):
    store = backend.open(scope_a)
    _chat(store)
    epoch = store.runtime.begin_epoch(instance_id="bound-turn")
    _mutate(store, epoch, "on", 0, "enable")
    target = _install(store, epoch)
    assert store.web_push.set_preview(store.web_push.active(target), True) is True
    admission, created = store.admissions.admit(
        epoch=epoch, principal_id=_OWNER, session_id=_SESSION, request_id="ask", payload={"text": "Test"},
        response_ready_control=True, push_target=target)
    assert created and admission.web_push and admission.response_ready_control
    assert store.admissions.get(admission_id=admission.admission_id).web_push
    claim = store.admissions.claim(epoch=epoch, session_id=_SESSION)
    assert claim.web_push and claim.response_ready_control
    policy_args = dict(admission_id=claim.admission_id, epoch=epoch, generation=claim.generation,
                       session_id=_SESSION, principal=_OWNER, mode=None)
    with pytest.raises(AuthorityRefusal, match="^permission_denied$"):
        store.web_push.claimed_policy(**policy_args, authorize=lambda: False)
    assert store.web_push.claimed_policy(**policy_args, authorize=lambda: True)["effective"] == "on"
    terminal = store.admissions.settle(epoch=epoch, admission_id=claim.admission_id, generation=claim.generation,
                                       outcome="failed", result={"result": {"final_response": "fixture-canary"}})
    assert terminal.web_push and terminal.outcome == "failed"
    now = time.time() + 10
    delivery = store.web_push.claim(now)
    assert delivery["id"] == claim.admission_id
    preview, data = store.web_push.preview_data(delivery)
    assert preview is True and data["answer"] == "The response could not be completed."
    assert store.web_push.click_target(target, 0, claim.admission_id, _SESSION, now)
    revision = store.web_push.policy(_SESSION)["revision"]
    _mutate(store, epoch, "off", revision, "disable")
    assert store.web_push.dispatch_preview(delivery) is None
    store.web_push.finish(delivery, now + 20)
    _mutate(store, epoch, "on", revision + 1, "reenable")
    assert not store.web_push.next_ready(now + 120)


@pytest.mark.parametrize("operation", ["install", "policy-read", "policy-write", "profile-default"])
def test_web_push_stale_epoch_is_typed_and_preserves_state(backend, scope_a, operation):
    store = backend.open(scope_a)
    _chat(store)
    epoch = store.runtime.begin_epoch(instance_id="push-fence")
    enrollment = _enrollment()
    target = PushAdmissionTarget(enrollment.device, enrollment.owner, enrollment.login, enrollment.vapid, 0, "")
    admission, _ = store.admissions.admit(
        epoch=epoch, principal_id=_OWNER, session_id=_SESSION, request_id="turn",
        payload={"text": "test"}, response_ready_control=True)
    claim = store.admissions.claim(epoch=epoch, session_id=_SESSION)
    assert claim.admission_id == admission.admission_id
    before_policy = store.web_push.policy(_SESSION)
    before_default = store.web_push.profile_default()
    before_grants = store.web_push.grants(enrollment.device, store.owner_profile)

    def call(candidate):
        if operation == "install":
            return store.web_push.install(enrollment, candidate, lambda: True, 0, 0)
        if operation == "profile-default":
            return store.web_push.change_profile_default(candidate, True, before_default["revision"], lambda: None)
        return store.web_push.claimed_policy(
            admission_id=admission.admission_id, epoch=candidate, generation=claim.generation,
            session_id=_SESSION, principal=_OWNER, mode="on" if operation == "policy-write" else None,
            authorize=lambda: True)

    with pytest.raises(FenceStale) as stale:
        call(epoch + 1)
    assert stale.value.kind is StaleFenceKind.STALE_EPOCH
    assert stale.value.reason == "stale_epoch"
    assert store.web_push.active(target) is None
    assert store.web_push.grants(enrollment.device, store.owner_profile) == before_grants
    assert store.web_push.policy(_SESSION) == before_policy
    assert store.web_push.profile_default() == before_default
    assert store.web_push.claim(time.time() + 10) is None

    saved = call(epoch)
    if operation == "install":
        assert saved and store.web_push.active(target)["version"] == saved
    elif operation == "profile-default":
        assert saved == {"enabled": True, "revision": before_default["revision"] + 1}
    elif operation == "policy-write":
        assert saved["mode"] == "on"
    else:
        assert saved == {key: before_policy[key] for key in ("mode", "default", "effective")}


@pytest.mark.parametrize("outcome", ["completed", "failed", "interrupted", "off", "unbound"])
def test_delivery_decision_is_the_settlement_fact(backend, scope_a, outcome):
    store = backend.open(scope_a)
    _chat(store)
    epoch = store.runtime.begin_epoch(instance_id="delivery-decision")
    if outcome != "off":
        _mutate(store, epoch, "on", 0, "enable")
    target = _install(store, epoch)
    admission, _ = store.admissions.admit(
        epoch=epoch, principal_id=_OWNER, session_id=_SESSION, request_id="turn", payload={"text": "Test"},
        push_target=None if outcome == "unbound" else target)
    event = admission.admission_id

    def decision(now=None, *, device=target, profile_grant=0, session=_SESSION, event_id=event):
        return store.web_push.delivery_decision(
            device, profile_grant, event_id, session, time.time() if now is None else now)

    assert not decision()
    claim = store.admissions.claim(epoch=epoch, session_id=_SESSION)
    assert not decision()
    terminal = store.admissions.settle(
        epoch=epoch, admission_id=event, generation=claim.generation,
        outcome=outcome if outcome in {"completed", "failed", "interrupted"} else "completed",
        result={"result": {"final_response": "synthetic"}})
    expected = outcome in {"completed", "failed"}
    assert terminal.status == "terminal"
    assert decision() is expected
    assert decision() is expected
    assert not store.web_push.click_target(target, 0, event, _SESSION, time.time())
    assert not decision(device=replace(target, device="another"))
    assert not decision(device=replace(target, login="earlier"))
    assert not decision(device=replace(target, owner="other-owner"))
    assert not decision(device=replace(target, grant=target.grant + 1))
    assert not decision(device=replace(target, vapid="old-key"))
    assert not decision(profile_grant=1)
    assert not decision(session="other-session")
    if not expected:
        assert store.web_push.claim(time.time() + 10) is None
        return

    if outcome == "completed":
        assert store.web_push.seen(event, target.device, target.owner, target.login)
        assert decision()
        assert store.web_push.claim(time.time() + 10) is None
    else:
        delivery = store.web_push.claim(time.time() + 10)
        assert delivery["id"] == event
        assert decision(delivery["expires_at"] - 1)
        assert not decision(delivery["expires_at"])
        store.web_push.finish(delivery, None)
        assert decision()
    revision = store.web_push.policy(_SESSION)["revision"]
    _mutate(store, epoch, "off", revision, "disable")
    assert decision()
    assert store.web_push.revoke_profile(target.device, target.owner, target.login, store.owner_profile) == 1
    assert not decision(profile_grant=1)
    assert store.web_push.enroll(replace(_enrollment(), material="replacement"), store.owner_profile,
                                 epoch, lambda: True) == 0
    assert not decision(profile_grant=1)
