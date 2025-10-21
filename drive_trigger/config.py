import os
from google.oauth2 import service_account

SERVICE_ACCOUNT_FILE = os.getenv("SERVICE_ACCOUNT_FILE", "service_account.json")
SCOPES = ["https://www.googleapis.com/auth/drive.readonly"]

# REQUIRED: the folder you want to monitor (get from Drive URL)
FOLDER_ID = os.getenv("FOLDER_ID", "1OgMJiekqIyOwKz5D7DP-JzbP9g5AO9fm")

# Webhook endpoint exposed over HTTPS (ngrok or your domain)
WEBHOOK_URL = os.getenv("WEBHOOK_URL", "https://tribal-formation-gym-stood.trycloudflare.com/drive/webhook")

# Optional secret you control; sent back in notifications to verify authenticity
CHANNEL_TOKEN = os.getenv("CHANNEL_TOKEN", "super-secret-string")

# Arbitrary unique channel ID you assign (change on each renewal if you want)
CHANNEL_ID = os.getenv("CHANNEL_ID", "drive-channel-001")

def get_credentials():
    return service_account.Credentials.from_service_account_file(
        SERVICE_ACCOUNT_FILE, scopes=SCOPES
    )
