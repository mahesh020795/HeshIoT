FROM python:3.12-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade libzstd1 \
    && rm -rf /var/lib/apt/lists/*
RUN adduser --disabled-password --gecos "" spark
COPY pyproject.toml ./
RUN --mount=type=cache,target=/root/.cache/pip pip install --upgrade "pip==26.3" "setuptools>=84.1.0,<85" && pip install .
COPY app ./app
USER spark
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
