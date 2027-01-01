# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e
# Immutable Python 3.13 / Debian Trixie base; update digest only after image review.
FROM python:3.13.18-slim-trixie@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f AS base
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    HF_HOME=/models/huggingface \
    HF_HUB_CACHE=/models/huggingface/hub \
    TORCH_HOME=/models/torch \
    XDG_CACHE_HOME=/tmp/gigzlk-cache \
    TMPDIR=/tmp \
    HOME=/home/app \
    TOKENIZERS_PARALLELISM=false \
    OMP_NUM_THREADS=1
# Preserve the existing security floor; the pinned base already includes the fix.
RUN dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libzstd1)" ge '1.5.7+dfsg-1+deb13u1'

# Empty, fail-closed fallback; a named build context may supply reviewed wheels.
FROM scratch AS cpu_wheels

FROM base AS dependencies
WORKDIR /build
COPY requirements-lock.txt ./
RUN python -m venv /opt/venv \
    && /opt/venv/bin/python -m pip install --no-cache-dir --only-binary=:all: --no-deps -r requirements-lock.txt \
    && /opt/venv/bin/python -m pip check

# Optional model dependencies: externally reviewed, fully hashed Linux CPU wheels.
# This stage is NOT used by the default API build and never downloads model assets.
FROM base AS cpu-dependencies
WORKDIR /build
COPY requirements-lock.txt ./
COPY scripts/validate-cpu-wheelhouse.py ./scripts/
RUN --network=none --mount=from=cpu_wheels,target=/wheelhouse,ro \
    python -m venv /opt/venv \
    && python scripts/validate-cpu-wheelhouse.py --lock /wheelhouse/requirements-cpu.lock \
    && /opt/venv/bin/python -m pip install --no-cache-dir --no-index --no-deps --require-hashes --only-binary=:all: --find-links=/wheelhouse -r /wheelhouse/requirements-cpu.lock \
    && /opt/venv/bin/python -m pip check \
    && /opt/venv/bin/python scripts/validate-cpu-wheelhouse.py --installed \
    && /opt/venv/bin/python -m pip uninstall --yes pip \
    && chmod -R a-w /opt/venv

FROM base AS runtime-common
WORKDIR /app
ENV PATH=/opt/venv/bin:$PATH
COPY requirements-lock.txt ./
COPY app/ ./app/
COPY vector-model.json ./
COPY scripts/benchmark-vector-latency.py scripts/evaluate-vector-retrieval.py scripts/evaluate-heldout-rankings.py scripts/vector_publication.py scripts/check-container-runtime.py scripts/validate-cpu-wheelhouse.py scripts/verify-offline-artifacts.py ./scripts/
COPY evaluation/evidence/e5-cache-assets-v1.json ./evaluation/evidence/e5-cache-assets-v1.json
RUN /usr/local/bin/python -m pip uninstall --yes pip \
    && groupadd --gid 10001 app \
    && useradd --uid 10001 --gid app --no-create-home app \
    && mkdir -p /home/app /models/huggingface/hub /models/torch \
    && chown -R app:app /home/app /models \
    && chmod -R a-w /app
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.build_opener(urllib.request.ProxyHandler({})).open('http://127.0.0.1:8000/health/ready', timeout=3).close()"]
CMD ["python", "-m", "uvicorn", "app.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]

FROM runtime-common AS runtime
USER root
COPY --from=dependencies /opt/venv /opt/venv
RUN /opt/venv/bin/python -m pip uninstall --yes pip && chmod -R a-w /opt/venv
USER 10001:10001

FROM runtime-common AS model-cpu
USER root
# COPY preserves the CPU stage's already non-writable modes, avoiding a full
# overlay copy-up of the installed venv just to change permission metadata.
COPY --from=cpu-dependencies /opt/venv /opt/venv
USER 10001:10001
RUN python scripts/validate-cpu-wheelhouse.py --installed

# Keep existing docker build callers on the small, locked API image by default.
FROM runtime AS api
