# Working Gemini Models (Current Key)

Last verified: 2026-03-03  
Validation method: `generateContent` ping request per model against the Gemini API.

## Models that worked

- `gemini-2.5-flash`
- `gemini-2.5-flash-lite`
- `gemini-2.5-flash-lite-preview-09-2025`
- `gemini-3-flash-preview`
- `gemini-3.1-flash-lite-preview`
- `gemini-flash-latest`
- `gemini-flash-lite-latest`
- `gemini-robotics-er-1.5-preview`
- `gemma-3-12b-it`
- `gemma-3-1b-it`
- `gemma-3-27b-it`
- `gemma-3-4b-it`
- `gemma-3n-e2b-it`
- `gemma-3n-e4b-it`

## Models that failed for this key (high-level)

- `gemini-2.5-pro` and several pro/advanced variants returned `429` quota errors.
- `gemini-2.0-flash` and related 2.0 variants returned `429` quota errors.
- Some specialized models failed for non-quota reasons (for example response-modality or API-method constraints).

## Recommended model for this project now

Use:

- `GEMINI_MODEL=gemini-2.5-flash`

Cloud Run update command:

```bash
gcloud run jobs update kspt-ai-alignment \
  --region us-central1 \
  --project engr49x-kspt \
  --update-env-vars GEMINI_MODEL=gemini-2.5-flash
```

## Re-test command (all models)

Run this in Cloud Shell after changing keys or billing:

```bash
python3 - <<'PY'
import json, urllib.request, urllib.error
KEY = input("Paste key: ").strip()
models = json.loads(urllib.request.urlopen(
    f"https://generativelanguage.googleapis.com/v1beta/models?key={KEY}", timeout=30
).read().decode()).get("models", [])
for m in sorted({x["name"].split("/", 1)[1] for x in models if "generateContent" in x.get("supportedGenerationMethods", [])}):
    req = urllib.request.Request(
        f"https://generativelanguage.googleapis.com/v1beta/models/{m}:generateContent?key={KEY}",
        data=b'{"contents":[{"parts":[{"text":"ping"}]}]}',
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        urllib.request.urlopen(req, timeout=30).read()
        print("OK  ", m)
    except urllib.error.HTTPError as e:
        print("FAIL", m, e.code)
PY
```
