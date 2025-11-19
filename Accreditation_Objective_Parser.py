"""
to run, type this in terminal
pip install pdfplumber # if you haven't done so already
$ python Accreditation_Objective_Parser.py
$ sqlite3 CAPTE_Objectives.db
$ .tables
$ .headers on
$ .mode column
$ SELECT * FROM objectives;
"""
import re
import sqlite3
import pdfplumber

PDF_FILE = "2024CAPTEAccreditationRequirements.pdf"
DB_FILE = "CAPTE_Objectives.db"

# === SETUP DB ===
conn = sqlite3.connect(DB_FILE)
cur = conn.cursor()
cur.execute("""
CREATE TABLE IF NOT EXISTS objectives (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    objective_code TEXT UNIQUE,
    objective_text TEXT
)
""")
cur.execute("DELETE FROM objectives")
conn.commit()

# === EXTRACT TEXT FROM PDF ===
text_content = ""
try:
    with pdfplumber.open(PDF_FILE) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text()
            if page_text:
                text_content += page_text + "\n"
except FileNotFoundError:
    print(f"Error: {PDF_FILE} not found")
    conn.close()
    exit(1)

# === PARSE OBJECTIVES ===
code_pattern = re.compile(r"^(\d+[A-Z]\d*)(?:[.)-])?\s*", re.MULTILINE)
update_pattern = re.compile(r"(.*?)(?:\s+(?:Final version: Adopted|Updated).*)?$")

objectives = []
current_code = None
current_text = ""

for raw_line in text_content.splitlines():
    line = raw_line.strip()
    if not line:
        continue

    m = code_pattern.match(line)
    if m:
        # save the previous objective (if any)
        if current_code:
            cleaned_text = update_pattern.match(current_text).group(1).strip()
            objectives.append((current_code, cleaned_text))

        # start a new objective
        current_code = m.group(1)
        current_text = line[m.end():].strip()
    else:
        # continuation of the current objective
        if current_text:
            current_text += " " + line
        else:
            current_text = line

# save the last one
if current_code:
    cleaned_text = update_pattern.match(current_text).group(1).strip()
    objectives.append((current_code, cleaned_text))

# === PROCESS BULLETS DYNAMICALLY ===
def split_bullets(text):
    """
    Split text containing bullet points (•, ●, or ▪) into individual items.
    Returns list of strings.
    """
    # Replace bullet characters with a special marker
    text = re.sub(r'[•●▪]', '|||BULLET|||', text)
    # Split on the marker
    parts = text.split('|||BULLET|||')
    # Clean up each part
    items = [p.strip() for p in parts if p.strip()]
    return items

def process_objective(code, text):
    """
    Process an objective text and create sub-items if bullets are detected.
    Returns list of (code, text) tuples.
    """
    result = []
    
    # Check if text contains multiple bullet markers
    bullet_count = text.count('•') + text.count('●') + text.count('▪')
    
    if bullet_count >= 2:
        items = split_bullets(text)
        
        if len(items) > 1:
            # First item is usually the header
            header = items[0]
            if ':' not in header:
                header = header + ':'
            result.append((code, header))
            
            # Remaining items get letter suffixes
            letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
            for i, item in enumerate(items[1:]):
                if i < len(letters):
                    sub_code = f"{code}{letters[i]}"
                    
                    # Check if this item also has multiple bullets (nested structure)
                    nested_bullet_count = item.count('•') + item.count('●') + item.count('▪')
                    if nested_bullet_count >= 2:
                        nested_items = split_bullets(item)
                        if len(nested_items) > 1:
                            # This is a nested structure like 7D1C
                            nested_header = nested_items[0]
                            if ':' not in nested_header:
                                nested_header = nested_header + ':'
                            result.append((sub_code, nested_header))
                            
                            # Add numbered sub-items
                            for j, nested_item in enumerate(nested_items[1:], 1):
                                nested_sub_code = f"{sub_code}{j}"
                                result.append((nested_sub_code, nested_item))
                        else:
                            result.append((sub_code, item))
                    else:
                        result.append((sub_code, item))
            
            return result
    
    # No bullets or only one - return as-is
    result.append((code, text))
    return result

# Process all objectives to split bullets
processed_objectives = []
for code, text in objectives:
    processed = process_objective(code, text)
    processed_objectives.extend(processed)

# Insert into DB
inserted_count = 0
for code, text in processed_objectives:
    cur.execute("""
        INSERT OR IGNORE INTO objectives (objective_code, objective_text)
        VALUES (?, ?)
    """, (code, text))
    if cur.rowcount > 0:
        inserted_count += 1

conn.commit()
conn.close()
print(f"{inserted_count} objectives parsed and saved into {DB_FILE}")
print(f"Total objectives (including sub-items): {len(processed_objectives)}")
