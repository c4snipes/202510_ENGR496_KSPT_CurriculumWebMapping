"""
to run, type this in terminal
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
# Examples it matches: "1A", "1A1", "12B3." or "2C) "
code_pattern   = re.compile(r"^(\d+[A-Z]\d*)(?:[.)-])?\s*", re.MULTILINE)
update_pattern = re.compile(r"(.*?)(?:\s+(?:Final version: Adopted|Updated).*)?$")

objectives   = []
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
        current_code = m.group(1)                 # the code token (e.g., "1A1")
        current_text = line[m.end():].strip()     # text AFTER the code token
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

# insert into DB
for code, text in objectives:
    cur.execute("""
        INSERT INTO objectives (objective_code, objective_text)
        VALUES (?, ?)
    """, (code, text))

conn.commit()
conn.close()
print(f"✅ {len(objectives)} objectives parsed and saved into {DB_FILE}")
