from text_splitter import split_text
from file_processor import download_file, analyze_file
from keys import GEMINI_API_KEY

# === 🔧 CONFIG ===
# Replace these with your own test values
TEST_FILE_ID = "1hqw4eWVgnUVRS17DjsT35iuixsnITdHU"          # any file ID from Drive
SERVICE_ACCOUNT_FILE = "ds-kspt-fa369f3d21c5.json"
# GEMINI_API_KEY = "YOUR_GEMINI_API_KEY"


def main():

    # 1 Download the file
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
    
    try:
        file_name = text_output.splitlines()[3] + ".txt"
        file_name = file_name.replace(" ", "_")
        split_text(text_output)
        print("Text Split")
        with open(file_name, "a", encoding="utf-8") as f:
            f.write(text_output)
            f.write("\n")
    except Exception as e:
        print(f"Error splitting text: {e}")


if __name__ == "__main__":
    main()