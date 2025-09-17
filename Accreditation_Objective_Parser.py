"""
to run, type this in terminal
pip install pdfplumber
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
    objective_code TEXT,
    objective_text TEXT
)
""")
conn.commit()

# === EXTRACT TEXT FROM PDF ===
text_content = ""
with pdfplumber.open(PDF_FILE) as pdf:
    for page in pdf.pages:
        page_text = page.extract_text()
        if page_text:
            text_content += page_text + "\n"

# === PARSE OBJECTIVES ===
code_pattern = re.compile(r"^\d+[A-Z]\d*", re.MULTILINE)  # objective codes at start of line
# update_pattern = re.compile(r"(.*?)(?:\s+Updated.*)?$")  # matches text before "Updated"
update_pattern = re.compile(r"(.*?)(?:\s+Final version: Adopted.*)?$")  # matches text before "Final version"

objectives = []
current_code = None
current_text = ""

lines = text_content.splitlines()
for line in lines:
    line = line.strip()
    if not line:
        continue

    match = code_pattern.match(line)
    if match:
        # save previous
        if current_code:
            # remove any "Updated ..." text
            cleaned_text = update_pattern.match(current_text).group(1).strip()
            objectives.append((current_code, cleaned_text))

        # start new
        current_code = match.group(0)
        current_text = line
    else:
        current_text += " " + line

# save last objective
if current_code:
    cleaned_text = update_pattern.match(current_text).group(1).strip()
    objectives.append((current_code, cleaned_text))

# insert into DB
for code, text in objectives:
    cur.execute("""
        INSERT INTO objectives (objective_code, objective_text)
        VALUES (?, ?)
    """, (code, text))

conn.commit()
conn.close()
print(f"✅ {len(objectives)} objectives parsed and saved into {DB_FILE}")
