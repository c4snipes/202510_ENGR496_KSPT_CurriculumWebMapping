FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

# Minimal system packages used by pdfplumber/pypdfium2 runtime.
RUN apt-get update && apt-get install -y --no-install-recommends \
    antiword \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

# Keep original folder layout expected by scripts:
# /app/ai_alignment/... and optional /app/.env
COPY . /app/ai_alignment

# Default behavior: run Gemini batch analysis.
CMD ["python", "/app/ai_alignment/run_gemini.py"]
