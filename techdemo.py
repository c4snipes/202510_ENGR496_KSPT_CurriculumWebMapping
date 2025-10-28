# techdemo.py
import io
import os
import json
import time
import mimetypes
from pathlib import Path
from googleapiclient.http import MediaIoBaseDownload
from googleapiclient.discovery import build
from google.oauth2 import service_account
import google.generativeai as genai
from pdf2image import convert_from_path
from PIL import Image
from keys import GEMINI_API_KEY
import pytesseract

# --- CONFIG ---
SCOPES = ['https://www.googleapis.com/auth/drive.readonly']
SERVICE_ACCOUNT_FILE = "ds-kspt-fa369f3d21c5.json"
FOLDER_ID = "1OgMJiekqIyOwKz5D7DP-JzbP9g5AO9fm"  # 🔹 Replace this with your Drive folder ID 
DOWNLOAD_FOLDER = "downloads"
STATE_FILE = Path("state.json")


# =====================
# Google Drive Functions
# =====================
def authenticate(service_account_file):
    creds = service_account.Credentials.from_service_account_file(
        service_account_file, scopes=SCOPES
    )
    return build('drive', 'v3', credentials=creds)


def get_start_page_token(service):
    """Get the latest page token used to track changes."""
    token = service.changes().getStartPageToken().execute()["startPageToken"]
    print("Start page token:", token)
    return token


def load_state():
    if STATE_FILE.exists():
        return json.loads(STATE_FILE.read_text())
    return {}


def save_state(data):
    STATE_FILE.write_text(json.dumps(data, indent=2))


def download_file(file_id, service):
    """Download a file from Google Drive."""
    if not os.path.exists(DOWNLOAD_FOLDER):
        os.makedirs(DOWNLOAD_FOLDER)

    file = service.files().get(fileId=file_id).execute()
    file_name = file["name"]
    request = service.files().get_media(fileId=file_id)
    file_path = os.path.join(DOWNLOAD_FOLDER, file_name)

    with io.FileIO(file_path, "wb") as fh:
        downloader = MediaIoBaseDownload(fh, request)
        done = False
        while not done:
            status, done = downloader.next_chunk()
            if status:
                print(f"Downloading {file_name}: {int(status.progress() * 100)}%")

    print(f"Download complete: {file_path}")
    return file_path


def analyze_file(file_path, gemini_api_key):
    """
    Analyze a file (text, image, or PDF) using Gemini API if possible,
    otherwise fallback to Tesseract OCR for PDFs/images.
    """
    genai.configure(api_key=gemini_api_key)
    model = genai.GenerativeModel("gemini-2.5-flash")

    mime_type, _ = mimetypes.guess_type(file_path)
    file_ext = os.path.splitext(file_path)[1].lower()

    # --- Case 1: PDF file ---
    if file_ext == ".pdf":
        try:
            pages = convert_from_path(file_path)
            print(f"Converted {len(pages)} pages from PDF.")

            extracted_text = ""
            for i, page in enumerate(pages, start=1):
                print(f"Analyzing page {i}...")

                try:
                    response = model.generate_content([
                        "Extract all text from this scanned document page.",
                        page
                    ])

                    # --- Check if Gemini returned usable text ---
                    if hasattr(response, "text") and response.text and len(response.text.strip()) > 0:
                        extracted_text += response.text.strip() + "\n"
                    else:
                        print(f"Gemini skipped page {i} (possibly copyrighted). Using Tesseract fallback.")
                        text = pytesseract.image_to_string(page)
                        extracted_text += text + "\n"

                except Exception as e:
                    print(f"Gemini failed for page {i}: {e}. Using Tesseract fallback.")
                    text = pytesseract.image_to_string(page)
                    extracted_text += text + "\n"

            print(f"Extracted text length: {len(extracted_text)} chars total")
            return extracted_text.strip()

        except Exception as e:
            print(f"Error analyzing PDF: {e}")
            return ""

    # --- Case 2: Image file ---
    elif mime_type and mime_type.startswith("image/"):
        try:
            img = Image.open(file_path)
            try:
                response = model.generate_content([
                    "Extract all text from this image.",
                    img
                ])
                if hasattr(response, "text") and response.text and len(response.text.strip()) > 0:
                    text = response.text.strip()
                else:
                    print("Gemini returned no text for image. Using Tesseract fallback.")
                    text = pytesseract.image_to_string(img)
            except Exception as e:
                print(f"Gemini failed for image: {e}. Using Tesseract fallback.")
                text = pytesseract.image_to_string(img)

            print(f"Extracted text length: {len(text)} chars")
            return text

        except Exception as e:
            print(f"Error analyzing image: {e}")
            return ""

    # --- Case 3: Text file ---
    elif mime_type and mime_type.startswith("text/"):
        with open(file_path, "r", encoding="utf-8") as f:
            text = f.read()
        print(f"Text file read: {len(text)} chars")
        return text

    else:
        print(f"Unsupported file type: {file_ext}")
        return ""

# =====================
# Watch & Process Changes
# =====================
def process_new_files():
    """Continuously watch Drive for new files in the target folder."""
    service = authenticate(SERVICE_ACCOUNT_FILE)
    state = load_state()

    # Initialize token
    if "pageToken" not in state:
        state["pageToken"] = get_start_page_token(service)
        save_state(state)

    print("Watching for new files in Drive folder...")
    while True:
        try:
            response = service.changes().list(
                pageToken=state["pageToken"],
                spaces="drive",
                fields="nextPageToken,newStartPageToken,changes(fileId,file(name,parents,mimeType,createdTime))",
            ).execute()

            for change in response.get("changes", []):
                f = change.get("file")
                if not f:
                    continue

                # Filter: only files inside your folder
                parents = f.get("parents", [])
                if FOLDER_ID in parents:
                # if f.get("mimeType") != "application/vnd.google-apps.folder" and FOLDER_ID in f.get("parents", []):
                    # file_id = change['fileId']  # Correct way to get ID
                    # file_id = f["id"]
                    # file_name = f.get("name", "Unknown")
                    file_id = f.get("id") or change.get("fileId")
                    if not file_id:
                        print("Skipping change — missing file ID.")
                        continue

                    file_name = f.get("name", "Unknown")


                    print(f"New file detected: {file_name} ({f.get('mimeType')}) id={file_id}")

                    try:
                        file_path = download_file(file_id, service)
                        text_output = analyze_file(file_path, GEMINI_API_KEY)
                        print("Gemini extracted text:")
                        print(text_output[:500])
                        print("Analysis complete.\n")
                    except Exception as e:
                        print("Error processing file:", e)

                # Only process new files added under your folder
                '''
                parents = f.get("parents", [])
                if FOLDER_ID in parents:
                    print(f" New file detected: {f['name']} ({f['mimeType']}) id={change['fileId']}")
                    file_path = download_file(f['fileId'], service)
                    text_output = analyze_file(file_path, GEMINI_API_KEY)
                    print("Gemini extracted text:")
                    print(text_output[:500])  # preview
                    print("Analysis complete.\n")
                '''
            # Advance the page token
            if "nextPageToken" in response:
                state["pageToken"] = response["nextPageToken"]
                save_state(state)

            # Sleep before checking again
            time.sleep(10)  # every 10 seconds

        except Exception as e:
            print("Error watching Drive:", e)
            time.sleep(30)


# =====================
# Main Entry Point
# =====================
if __name__ == "__main__":
    process_new_files()
