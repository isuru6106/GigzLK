"""Explicit Step 4 candidate composition; no accepting defaults or live providers."""

import hashlib
from threading import Event

from app.abstention import LANGUAGES, LanguageSimilarityPolicy

from . import runtime
from .composition import ConsumerConfiguration, attach_consumer
from .contracts import Unavailable, canonical, local_result
from .prewarmed import REVISION, PersistentProcessor


def _prepare_policy(language_thresholds):
    # There is deliberately no reference-profile loader or fallback threshold.
    policy = LanguageSimilarityPolicy(language_thresholds)
    if any(set(values) != {"e5"} for values in language_thresholds.values()):
        raise Unavailable("ML_ACTIVATION_CONFIGURATION")
    normalized = {
        lang: {"e5": policy.select("e5", {}, language=lang)["min_similarity_threshold"]}
        for lang in LANGUAGES
    }
    digest = hashlib.sha256(
        canonical(
            {
                "schema_version": 1,
                "selection_policy": "LANGUAGE_SIMILARITY_V1",
                "model_revision": REVISION,
                "language_thresholds": normalized,
                "bm25_rescue_enabled": False,
            }
        ).encode()
    ).hexdigest()
    return policy, digest


def activation_policy_digest(language_thresholds):
    """Reference for the independent approval owner; computing it grants nothing."""
    return _prepare_policy(language_thresholds)[1]


class _ActivationGate:
    def __init__(self, configuration, readiness, approval, digest):
        self._closed = Event()
        self._configuration = configuration
        self._ready = getattr(readiness, "assert_current", None)
        self._approval = getattr(approval, "require_current", None)
        self._digest = digest
        if not callable(self._ready) or not callable(self._approval):
            raise Unavailable("ML_ACTIVATION_CONFIGURATION")
        self.assert_current()

    def _require_enabled(self):
        if self._closed.is_set() or runtime.DOMAIN_ATTACHMENT_READY is not True:
            raise Unavailable("ML_DOMAIN_ATTACHMENT_DISABLED")
        self._configuration.require_enabled()

    def assert_current(self):
        self._require_enabled()
        try:
            local_result(self._ready())
            local_result(self._approval(self._digest))
        except Exception:  # noqa: BLE001 - owner details never cross this boundary
            raise Unavailable("ML_ACTIVATION_UNAVAILABLE") from None
        self._require_enabled()

    def close(self):
        self._closed.set()


class ActivatedDomain:
    """Explicit component handle, not an HTTP endpoint or authorization provider."""

    def __init__(self, consumer, policy, digest, gate):
        self._consumer, self._policy, self._digest, self._gate = (
            consumer,
            policy,
            digest,
            gate,
        )

    @property
    def policy_digest(self):
        return self._digest

    def select(self, method, scores, *, language=None, k=3, assert_disclosure=None):
        self._gate.assert_current()
        if method != "e5" or not callable(assert_disclosure):
            raise Unavailable("ML_DISCLOSURE_UNAVAILABLE")

        def check_disclosure():
            try:
                local_result(assert_disclosure())
            except Exception:  # noqa: BLE001 - no private authority/provider error details
                raise Unavailable("ML_DISCLOSURE_UNAVAILABLE") from None

        # Request-local callback must be owner-bound to the exact account, action,
        # candidate pool and source revisions. There is no accepting callback here.
        check_disclosure()
        self._gate.assert_current()
        result = self._policy.select(method, scores, language=language, k=k)
        check_disclosure()
        self._gate.assert_current()
        return result

    def once(self):
        self._gate.assert_current()
        result = self._consumer.once()
        self._gate.assert_current()
        return result

    def run(self, stop):
        try:
            self._gate.assert_current()
            self._consumer.run(stop)
        finally:
            self.close()

    def close(self):
        self._gate.close()
        self._consumer.close()


def activate(
    configuration,
    *,
    language_thresholds=None,
    policy_approval=None,
    readiness=None,
    processor=None,
    **bindings,
):
    if runtime.DOMAIN_ATTACHMENT_READY is not True:
        raise Unavailable("ML_DOMAIN_ATTACHMENT_DISABLED")
    if type(configuration) is not ConsumerConfiguration:
        raise Unavailable("ML_ACTIVATION_CONFIGURATION")
    gate = None
    try:
        # Preserve the existing production/staging prohibition and local budgets.
        configuration.require_enabled()
        policy, digest = _prepare_policy(language_thresholds)
        gate = _ActivationGate(configuration, readiness, policy_approval, digest)
        if type(processor) is not PersistentProcessor or processor.mode != "e5":
            raise Unavailable("ML_ACTIVATION_CONFIGURATION")
        processor.assert_ready()  # Never warm implicitly or replace cache failures.
        consumer = attach_consumer(
            configuration, readiness=gate, processor=processor, **bindings
        )
        try:
            gate.assert_current()
            return ActivatedDomain(consumer, policy, digest, gate)
        except Exception:
            gate.close()
            consumer.close()
            raise
    except Unavailable:
        if gate is not None:
            gate.close()
        raise
    except Exception:  # noqa: BLE001 - configuration/provider details remain internal
        if gate is not None:
            gate.close()
        raise Unavailable("ML_ACTIVATION_UNAVAILABLE") from None
