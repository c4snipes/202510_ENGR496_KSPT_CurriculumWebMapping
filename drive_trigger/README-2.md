# 🚀 Drive-Trigger + Gemini Analyzer

This connects a Google Drive folder to your local analyzer. When a file is added to the target folder, Google notifies your webhook → it downloads the file → analyzes it with Gemini → splits the text.

---

## 🧩 Repo Layout (expected)
```
drive_trigger/
├── config.py
├── watch_changes.py
├── webhook_server.py
├── main.py
├── file_processor.py
├── text_splitter.py
├── keys.py                 # GEMINI_API_KEY
├── service_account.json    # Google service account with Drive API
├── state.json              # auto-created; holds startPageToken/channel
└── requirements.txt
```

> Keep all these files in the same folder (`drive_trigger/`).

---

## 🧠 Prerequisites

### 1) Python deps
```bash
pip install -r requirements.txt
pip install google-generativeai langchain-text-splitters pdf2image
```

### 2) Poppler (for PDF handling on macOS)
```bash
brew install poppler
```
Verify:
```bash
pdfinfo -v
```

### 3) Keys
Create `keys.py` (same folder):
```python
GEMINI_API_KEY = "your-gemini-api-key"
```

### 4) Google setup
- Enable **Drive API** in your GCP project
- Download **service account key** to `service_account.json`
- Share your target Drive folder with the service-account email

---

## 🌐 Public HTTPS for the Webhook

Use a tunnel so Google can reach your local server.

### Cloudflare Tunnel (quick)
```bash
cloudflared tunnel --url http://localhost:5050
```
Copy the printed URL, e.g.:
```
https://abc123.trycloudflare.com
```
Set it in `config.py`:
```python
WEBHOOK_URL = "https://abc123.trycloudflare.com/drive/webhook"
```

*(ngrok also works: `ngrok http 5050` → use the https URL.)*

> If you change the public URL, **re-run the watch** with a **new CHANNEL_ID**.

---

## ⚙️ Running (3 terminals)

### Terminal 1 — Webhook
```bash
cd drive_trigger
python3 webhook_server.py
```
You should see it serving on port **5050**.

### Terminal 2 — Tunnel
```bash
cloudflared tunnel --url http://localhost:5050
# or: ngrok http 5050
```
Paste the public URL into `config.py` as `WEBHOOK_URL`.

### Terminal 3 — Register the Drive watch
```bash
python3 watch_changes.py
```
You should see:
```
Watch channel started: {...}
```

Now upload a file **into the folder specified by `FOLDER_ID`** in `config.py`.  
The webhook terminal will show the download/analyze/split logs.

---

## 🧩 Notes & Troubleshooting

- **Port 5000 busy on macOS**: Use port **5050** (already configured) or disable *AirPlay Receiver*.
- **“No such file or directory: '...json'”**: Use `config.get_credentials()` or ensure `service_account.json` exists in the same folder.
- **“Is poppler installed and in PATH?”**: run `brew install poppler`.
- **Duplicate webhooks**: normal for Drive; optionally de-dupe in `webhook_server.py`.
- **state.json**: do not delete; it stores the incremental `startPageToken`.

---

## 🏁 One-liner recap
```bash
# 1) Webhook
python3 webhook_server.py
# 2) Tunnel (copy URL into config.py → WEBHOOK_URL)
cloudflared tunnel --url http://localhost:5050
# 3) Drive watch
python3 watch_changes.py
# → add file to Drive folder → pipeline runs automatically 🎉
```
