from flask import Flask, request, abort
import hmac, hashlib, json
from pathlib import Path
from googleapiclient.discovery import build
from config import get_credentials, FOLDER_ID, CHANNEL_TOKEN

# >>> added
import threading
# Try to import your analyzer. Prefer a function that accepts file_id; fall back to main().
try:
    from main import run_pipeline as _analyze   # change 'main' if your analyzer file has a different name
    _ANALYZE_TAKES_FILE_ID = True
except Exception:
    from main import main as _analyze           # change 'main' if needed
    _ANALYZE_TAKES_FILE_ID = False

STATE_PATH = Path("state.json")
app = Flask(__name__)

def _load_state():
    if STATE_PATH.exists():
        return json.loads(STATE_PATH.read_text())
    return {}

def _save_state(data):
    STATE_PATH.write_text(json.dumps(data, indent=2))

def get_drive_service():
    creds = get_credentials()
    return build("drive", "v3", credentials=creds)

# >>> added
def _kickoff_analysis(file_id: str | None):
    """Run your analyzer off-thread so the webhook returns immediately."""
    try:
        if _ANALYZE_TAKES_FILE_ID:
            _analyze(file_id=file_id)
        else:
            _analyze()
    except Exception as e:
        print("Analyzer error:", e)

@app.route("/drive/webhook", methods=["POST"])
def drive_webhook():
    # Basic authenticity checks (channel token + required headers)
    channel_token = request.headers.get("X-Goog-Channel-Token")
    resource_state = request.headers.get("X-Goog-Resource-State")  # 'change', 'sync', etc.
    resource_id = request.headers.get("X-Goog-Resource-Id")        # must match what we saved

    if CHANNEL_TOKEN and channel_token != CHANNEL_TOKEN:
        abort(403)

    if not resource_state or not resource_id:
        # Malformed or non-Drive request
        return ("Ignored", 200)

    # ACK fast; do heavy work after verifying minimal headers.
    try:
        process_changes_delta()
    except Exception as e:
        # Even on error, return 2xx so Drive doesn't throttle the channel
        print("Error processing delta:", e)

    return ("OK", 200)

def process_changes_delta():
    """
    Pulls changes since last stored pageToken and prints any new files
    added under FOLDER_ID. Now also triggers your analyzer.
    """
    state = _load_state()
    if "startPageToken" not in state:
        print("No startPageToken in state; run watch_changes.py first.")
        return

    svc = get_drive_service()
    page_token = state["startPageToken"]

    while page_token:
        changes = svc.changes().list(
            pageToken=page_token,
            spaces="drive",
            fields="nextPageToken,newStartPageToken,changes(fileId,file(name,parents,mimeType,createdTime))"
        ).execute()

        for ch in changes.get("changes", []):
            f = ch.get("file")
            if not f:
                continue

            # Filter: new file under the target folder
            parents = f.get("parents", [])
            if FOLDER_ID in parents:
                file_id = ch["fileId"]
                print(f"[NEW FILE IN FOLDER] {f['name']} ({f['mimeType']}) id={file_id} created={f.get('createdTime')}")
                # >>> added: fire your analyzer asynchronously
                threading.Thread(target=_kickoff_analysis, args=(file_id,), daemon=True).start()

        # Advance the page token
        page_token = changes.get("nextPageToken")
        if not page_token:
            # Save the newStartPageToken for the next delta cycle
            new_token = changes.get("newStartPageToken")
            if new_token:
                state["startPageToken"] = new_token
                _save_state(state)
                print("Advanced startPageToken ->", new_token)

if __name__ == "__main__":
    # Run: FLASK_APP=webhook_server.py flask run --port 5000
    app.run(host="0.0.0.0", port=5050)
