# This program will create a json file based on a pdf uploaded with CAPTE standards. 
import json
import re
import pdfplumber

def extract_capte_standards_v2(pdf_path, output_json_path):
    """
    Extracts CAPTE standards, handling both single-line standards and 
    multi-item lists (like 7A or 7D7) by expanding them into sub-codes 
    (e.g., 7A.01, 7A.02) to match the captestandards.json structure.
    """
    
    standards_data = {}
    
    # Regex to find the start of a standard (e.g., "1A", "7D1", "7D23", "7A")
    # Matches: Start of line -> Digits -> Letters -> Optional Numbers/Dots
    standard_pattern = re.compile(r"^\s*(?P<code>\d+[A-Z]+[\w\.]*)\s+(?P<text>.*)")
    
    # Regex to identify bullet points in the text (for expanding lists)
    bullet_pattern = re.compile(r"^\s*[•\-\–o]\s+(?P<item_text>.*)")

    current_code = None
    current_preamble = [] # Text before the bullets start
    current_list_items = [] # List of bullet points found
    is_collecting_bullets = False

    def save_standard(code, preamble_lines, list_items):
        """Helper to format and save a standard or expand a list."""
        full_preamble = " ".join(preamble_lines).strip()
        
        if not list_items:
            # Case 1: Simple Standard (No bullets)
            standards_data[code] = {
                "objective_text": full_preamble,
                "objective_code": code
            }
        else:
            # Case 2: List Standard (Expand into .01, .02, etc.)
            for i, item in enumerate(list_items, 1):
                # Generate sub-code (e.g., 7A -> 7A.01)
                sub_code = f"{code}.{i:02d}"
                
                # Combine preamble with list item. 
                # If preamble ends with ':', keep it flowing naturally.
                combined_text = f"{full_preamble} {item}"
                
                standards_data[sub_code] = {
                    "objective_text": combined_text,
                    "objective_code": sub_code
                }

    try:
        with pdfplumber.open(pdf_path) as pdf:
            print(f"Processing {len(pdf.pages)} pages...")
            
            for page in pdf.pages:
                text = page.extract_text()
                if not text:
                    continue
                
                lines = text.split('\n')
                
                for line in lines:
                    std_match = standard_pattern.match(line)
                    bullet_match = bullet_pattern.match(line)
                    
                    if std_match:
                        # --- New Standard Detected ---
                        # 1. Save the previous standard
                        if current_code:
                            save_standard(current_code, current_preamble, current_list_items)
                        
                        # 2. Reset for new standard
                        current_code = std_match.group("code")
                        initial_text = std_match.group("text").strip()
                        current_preamble = [initial_text] if initial_text else []
                        current_list_items = []
                        is_collecting_bullets = False
                        
                    elif bullet_match and current_code:
                        # --- Bullet Point Detected ---
                        # This indicates we are likely in a list standard (like 7A)
                        is_collecting_bullets = True
                        current_list_items.append(bullet_match.group("item_text").strip())
                        
                    else:
                        # --- Continuation Text ---
                        if current_code:
                            clean_line = line.strip()
                            if clean_line:
                                if is_collecting_bullets:
                                    # Append text to the *last* bullet point captured
                                    if current_list_items:
                                        current_list_items[-1] += " " + clean_line
                                else:
                                    # Append text to the main preamble
                                    current_preamble.append(clean_line)

        # Save the very last standard found
        if current_code:
            save_standard(current_code, current_preamble, current_list_items)

        # Write to JSON
        with open(output_json_path, 'w', encoding='utf-8') as json_file:
            json.dump(standards_data, json_file, indent=4, ensure_ascii=False)
            
        print(f"Success! Created '{output_json_path}' with {len(standards_data)} entries.")

    except Exception as e:
        print(f"An error occurred: {e}")

if __name__ == "__main__":
    # Ensure these filenames match your local files
    input_pdf = "2024CAPTEAccreditationRequirements.pdf"
    output_json = "captestandards_generated.json"
    
    extract_capte_standards_v2(input_pdf, output_json)