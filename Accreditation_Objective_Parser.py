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
import os

PDF_FILE = "2024CAPTEAccreditationRequirements.pdf"
DB_FILE = "CAPTE_Objectives.db"

# === SETUP DB ===
conn = sqlite3.connect(DB_FILE)
cur = conn.cursor()
# Ensure table exists with UNIQUE constraint on objective_code
cur.execute("""
CREATE TABLE IF NOT EXISTS objectives (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    objective_code TEXT UNIQUE,
    objective_text TEXT
)
""")
# Clear existing data for new file processing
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

# insert into DB, ignoring duplicates
inserted_count = 0
for code, text in objectives:
    cur.execute("""
        INSERT OR IGNORE INTO objectives (objective_code, objective_text)
        VALUES (?, ?)
    """, (code, text))
    if cur.rowcount > 0:
        inserted_count += 1

conn.commit()
conn.close()
print(f"{inserted_count} objectives parsed and saved into {DB_FILE}")