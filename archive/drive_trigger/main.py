from text_splitter import split_text
from file_processor import download_file, analyze_file
from keys import GEMINI_API_KEY

# === 🔧 CONFIG ===
# Replace these with your own test values
TEST_FILE_ID = "1xT5P2NogUQusGGFCEefsO8Izub6qKqo-"          # any file ID from Drive
SERVICE_ACCOUNT_FILE = "ds-kspt-fa369f3d21c5.json"
# GEMINI_API_KEY = "YOUR_GEMINI_API_KEY"

def run_pipeline(file_id: str | None = None):
    target_file_id = file_id or TEST_FILE_ID

    # 1) Download the file
    try:
        file_path = download_file(target_file_id, SERVICE_ACCOUNT_FILE)
        print(f"[pipeline] File downloaded to: {file_path}")
    except Exception as e:
        print(f"[pipeline] Error downloading file: {e}")
        return

    # 2) Analyze with Gemini
    text_output = None
    try:
        text_output = analyze_file(file_path, GEMINI_API_KEY)
        print("[pipeline] Gemini extracted text (preview):")
        if isinstance(text_output, str):
            print(text_output[:1000])
        else:
            print(str(text_output)[:1000])
        print("[pipeline] Analysis complete.")
    except Exception as e:
        print(f"[pipeline] Error analyzing file: {e}")
        # keep going only if we have text_output
        if not text_output:
            return

    # 3) Split text
    try:
        split_text(text_output)
        print("[pipeline] Text split complete.")
    except Exception as e:
        print(f"[pipeline] Error splitting text: {e}")

def main():
    # preserve your original behavior for manual runs
    run_pipeline()

if __name__ == "__main__":
    main()
