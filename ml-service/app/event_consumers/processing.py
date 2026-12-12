"""Purpose-specific advisory processing over independently authorized snapshots."""

import json
import runpy
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from app.offline_payment_suggestions import BASELINE_VERSION, PaymentSuggestionRequest
from app.offline_review_signals import (
    ActivityWindow,
    JobDraft,
    ReviewComparison,
    ReviewText,
    analyze_review,
    assess_activity_risk,
    check_job_quality,
    detect_fake_review_signals,
)

from .contracts import Unavailable, canonical, exact, local_result


@dataclass(frozen=True)
class Processed:
    result_json: str
    vector: str | None = None

    def __init__(self, value, vector=None):
        object.__setattr__(self, "result_json", canonical(value))
        object.__setattr__(self, "vector", vector)

    @property
    def value(self):
        return json.loads(self.result_json)


class DeniedPayEvidence:
    def estimate(self, request):
        return {
            "status": "ABSTAIN",
            "reason": "APPROVED_SOURCE_BOUND_DATA_UNAVAILABLE",
            "baseline_version": BASELINE_VERSION,
            "currency": "LKR",
            "pay_unit": "ACTUAL_HOUR",
            "target": "HISTORICAL_RECEIVED_PAY_NOT_ADVERTISED_BUDGET",
            "production_ready": False,
        }


class SourceBoundPayEvidence:
    """Reuse importer/exporter approval and quality gates; paths NEVER come from events."""

    def __init__(
        self, *, source, normalized, review, timestamp_format, cutoff, assert_current
    ):
        root = Path(__file__).resolve().parents[2]
        validator = runpy.run_path(str(root / "scripts/validate-payment-review.py"))
        self.paths = tuple(
            validator["private_path"](str(p)) for p in (source, normalized, review)
        )
        if type(cutoff) is not date or cutoff.day != 1:
            raise ValueError("Frozen chronological cutoff required")
        self.cutoff, self.timestamp_format, self.check = (
            cutoff,
            timestamp_format,
            assert_current,
        )
        self.run = runpy.run_path(str(root / "scripts/suggest-offline-payment.py"))[
            "run"
        ]

    def estimate(self, request):
        local_result(self.check())
        result = self.run(*self.paths, self.timestamp_format, self.cutoff, request)
        local_result(self.check())
        return result


class E5Encoder:
    """Pinned existing E5 policy, local safetensors only; no download/network fallback."""

    def __init__(self):
        root = Path(__file__).resolve().parents[2]
        self.manifest = json.loads((root / "vector-model.json").read_text())
        if self.manifest != {
            "model_name": "intfloat/multilingual-e5-small",
            "dimensions": 384,
            "preprocessing_version": "e5-prefix-normalized-v1",
            "max_sequence_length": 512,
            "normalize_embeddings": True,
            "model_revision": "614241f622f53c4eeff9890bdc4f31cfecc418b3",
        }:
            raise Unavailable("Unreviewed embedding model")
        self.model = None

    def encode(self, text):
        if self.model is None:
            from sentence_transformers import SentenceTransformer

            self.model = SentenceTransformer(
                self.manifest["model_name"],
                revision=self.manifest["model_revision"],
                local_files_only=True,
                trust_remote_code=False,
                token=False,
                device="cpu",
                model_kwargs={"use_safetensors": True},
            )
            self.model.max_seq_length = self.manifest["max_sequence_length"]
        # Reuse the existing normalized384-vector validation; no synthetic ID mapping.
        from scripts.vector_publication import vector_literal

        vector = self.model.encode(
            ["passage: " + text],
            prompt="",
            normalize_embeddings=True,
            convert_to_numpy=True,
        )[0]
        return vector_literal(vector)


class Processor:
    def __init__(self, encoder=None, pay_evidence=None):
        self.encoder = encoder
        self.pay = pay_evidence or DeniedPayEvidence()

    def process(self, snapshot, purpose):
        data = json.loads(snapshot.payload_json)
        if (
            snapshot.source.kind == "review"
            and snapshot.visibility != "PRIVATE_ML_APPROVED"
        ):
            raise Unavailable("Current Review visibility/analysis policy required")
        if purpose == "embedding":
            exact(data, ("text",))
            if (
                not isinstance(data["text"], str)
                or not 1 <= len(data["text"].strip()) <= 10000
                or "\0" in data["text"]
                or self.encoder is None
            ):
                raise Unavailable("Embedding source/model unavailable")
            return Processed(
                {
                    "model": "intfloat/multilingual-e5-small",
                    "model_revision": "614241f622f53c4eeff9890bdc4f31cfecc418b3",
                    "dimensions": 384,
                    "preprocessing_version": "e5-prefix-normalized-v1",
                    "eligibility_granted": False,
                },
                self.encoder.encode(data["text"]),
            )
        if purpose == "job_quality":
            return Processed(
                {
                    "baseline": "job-quality-heuristics-v1",
                    "findings": [
                        f.model_dump(mode="json")
                        for f in check_job_quality(JobDraft.model_validate(data))
                    ],
                }
            )
        if purpose == "risk":
            # Missing authoritative completed-window counts stay unknown, never zero.
            return Processed(
                {
                    "baseline": "activity-heuristics-v1",
                    "assessment": assess_activity_risk(
                        ActivityWindow.model_validate(data)
                    ).model_dump(mode="json"),
                    "advisory_only": True,
                }
            )
        if purpose == "sentiment":
            return Processed(
                {
                    "baseline": "review-lexicon-v1",
                    "analysis": analyze_review(
                        ReviewText.model_validate(data)
                    ).model_dump(mode="json"),
                    "advisory_only": True,
                }
            )
        if purpose == "review_risk":
            return Processed(
                {
                    "baseline": "review-risk-heuristics-v1",
                    "signals": [
                        s.model_dump(mode="json")
                        for s in detect_fake_review_signals(
                            ReviewComparison.model_validate(data)
                        )
                    ],
                    "advisory_only": True,
                }
            )
        if purpose == "fair_pay":
            # Only a source-bound approved survey baseline can estimate. Job budgets,
            # advertised salaries and OnePay collection receipts are NOT observations.
            request = PaymentSuggestionRequest.model_validate(data)
            return Processed(self.pay.estimate(request))
        raise Unavailable("Unsupported processing purpose")
