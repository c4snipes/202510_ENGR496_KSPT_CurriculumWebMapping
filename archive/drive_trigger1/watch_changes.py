import json
import time
from pathlib import Path
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from config import get_credentials, WEBHOOK_URL, CHANNEL_ID, CHANNEL_TOKEN

STATE_PATH = Path("state.json")

def _load_state():
    if STATE_PATH.exists():
        return json.loads(STATE_PATH.read_text())
    return {}

def _save_state(data):
    STATE_PATH.write_text(json.dumps(data, indent=2))

def get_drive_service():
    creds = get_credentials()
    return build("drive", "v3", credentials=creds)

def init_or_refresh_watch():
    svc = get_drive_service()

    # 1) Obtain (or reuse) the start page token
    state = _load_state()
    if "startPageToken" not in state:
        token_resp = svc.changes().getStartPageToken().execute()
        state["startPageToken"] = token_resp["startPageToken"]
        _save_state(state)
        print("Initialized startPageToken:", state["startPageToken"])

    # 2) Register/renew the push channel on the "changes" collection
    body = {
        "id": CHANNEL_ID,           # unique string
        "type": "web_hook",
        "address": WEBHOOK_URL,     # your public HTTPS endpoint
        "token": CHANNEL_TOKEN      # echoed back by Google via X-Goog-Channel-Token
        # You may also set "params": {"ttl": "86400"} in Admin SDKs; Drive ignores TTL.
    }

    try:
        watch_resp = svc.changes().watch(pageToken=state["startPageToken"], body=body).execute()
        # Response includes resourceId and expiration (ms since epoch), which you must save
        state["channel"] = {
            "id": watch_resp["id"],
            "resourceId": watch_resp["resourceId"],
            "expiration": watch_resp.get("expiration")  # may be absent; treat as optional
        }
        _save_state(state)
        print("Watch channel started:", state["channel"])
        print("IMPORTANT: Keep startPageToken persistent; fetch deltas in the webhook.")
    except HttpError as e:
        print("Error starting watch:", e)
        raise

if __name__ == "__main__":
    init_or_refresh_watch()
