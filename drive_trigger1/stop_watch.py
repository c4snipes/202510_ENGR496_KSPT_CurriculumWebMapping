from googleapiclient.discovery import build
from config import get_credentials
import json, pathlib

state = json.loads(pathlib.Path("state.json").read_text())
creds = get_credentials()
svc = build("drive", "v3", credentials=creds)
svc.channels().stop(body={
    "id": state["channel"]["id"],
    "resourceId": state["channel"]["resourceId"]
}).execute()
print("Stopped channel:", state["channel"])
