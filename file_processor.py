# file_processor.py
import io
import mimetypes
from googleapiclient.http import MediaIoBaseDownload
from googleapiclient.discovery import build
from google.oauth2 import service_account
import google.generativeai as genai
import os
from keys import GEMINI_API_KEY
from pdf2image import convert_from_path
from PIL import Image
import pytesseract


"""
You need to run these two commands 
$ sudo apt-get update
$ sudo apt-get install poppler-utils
"""
SCOPES = ['https://www.googleapis.com/auth/drive.readonly']

def authenticate(service_account_file):
    creds = service_account.Credentials.from_service_account_file(service_account_file, scopes=SCOPES)
    service = build('drive', 'v3', credentials=creds)
    return service


def download_file(file_id, service_account_file, download_folder="downloads"):
    """Download a file from Google Drive."""
    if not os.path.exists(download_folder):
        os.makedirs(download_folder)

    service = authenticate(service_account_file)
    file = service.files().get(fileId=file_id).execute()
    file_name = file["name"]
    request = service.files().get_media(fileId=file_id)
    file_path = os.path.join(download_folder, file_name)

    with io.FileIO(file_path, "wb") as fh:
        downloader = MediaIoBaseDownload(fh, request)
        done = False
        while not done:
            status, done = downloader.next_chunk()
            print(f"Downloading {file_name}: {int(status.progress() * 100)}%")

    print(f"Download complete: {file_path}")
    return file_path

def analyze_file(file_path, gemini_api_key):
    """
    Analyze a file (text, image, or PDF) using Gemini API.
    Automatically handles scanned PDFs by converting pages to images.
    """
    # --- add at the top ---
import pytesseract

# --- inside analyze_file ---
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
            # Convert PDF pages to images
            pages = convert_from_path(file_path)
            print(f"Converted {len(pages)} pages from PDF.")

            extracted_text = ""
            for i, page in enumerate(pages, start=1):
                print(f"Analyzing page {i} with Gemini...")

                try:
                    response = model.generate_content([
                        "Extract all text from this scanned document page.",
                        page
                    ])

                    if hasattr(response, "text") and response.text:
                        extracted_text += response.text.strip() + "\n"
                    else:
                        print(f"No valid Gemini text for page {i}, using Tesseract fallback.")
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
                    "Extract all text from this image.", img
                ])
                if hasattr(response, "text") and response.text:
                    text = response.text.strip()
                else:
                    print("No valid Gemini text for image, using Tesseract fallback.")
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

    # --- Case 4: Unknown format ---
    else:
        print(f"Unsupported file type: {file_ext}")
        return ""
    '''
    genai.configure(api_key=gemini_api_key)
    model = genai.GenerativeModel("gemini-2.5-flash")

    mime_type, _ = mimetypes.guess_type(file_path)
    file_ext = os.path.splitext(file_path)[1].lower()

    # --- Case 1: PDF file ---
    if file_ext == ".pdf":
        try:
            # Convert PDF pages to images
            pages = convert_from_path(file_path)
            print(f"Converted {len(pages)} pages from PDF.")

            extracted_text = ""
            for i, page in enumerate(pages, start=1):
                print(f"Analyzing page {i}...")

                # Send the PIL image directly to Gemini
                response = model.generate_content([
                    "Extract all text from this scanned document page.",
                    page  # PIL.Image.Image
                ])
                extracted_text += response.text.strip() + "\n"

            print(f"Extracted text length: {len(extracted_text)} chars total")
            return extracted_text.strip()

        except Exception as e:
            print(f"Error analyzing PDF: {e}")
            return ""

    # --- Case 2: Image file ---
    elif mime_type and mime_type.startswith("image/"):
        try:
            img = Image.open(file_path)
            response = model.generate_content([
                "Extract all text from this image.", img
            ])
            text = response.text.strip()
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

    # --- Case 4: Unknown format ---
    else:
        print(f"Unsupported file type: {file_ext}")
        return ""
    '''
# === 🔧 CONFIG ===
# Replace these with your own test values
TEST_FILE_ID = "1xT5P2NogUQusGGFCEefsO8Izub6qKqo-"          # any file ID from Drive
SERVICE_ACCOUNT_FILE = "ds-kspt-fa369f3d21c5.json"
# GEMINI_API_KEY = "YOUR_GEMINI_API_KEY"


def main():

    # Download the file
    try:
        file_path = download_file(TEST_FILE_ID, SERVICE_ACCOUNT_FILE)
        print(f"File downloaded to: {file_path}")
    except Exception as e:
        print(f"Error downloading file: {e}")
        return

    # Analyze the file with Gemini
    try:
        text_output = analyze_file(file_path, GEMINI_API_KEY)
        print("Gemini extracted text:")
        print(text_output[:1000])  # show only the first 1000 chars for preview
        print("Analysis complete.")
    except Exception as e:
        print(f"Error analyzing file: {e}")


if __name__ == "__main__":
    main()