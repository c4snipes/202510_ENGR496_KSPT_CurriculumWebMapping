"""
To run, type this in terminal:
$ python Differentiate_Objectives.py
$ sqlite3 CAPTE_Objectives.db
$ .tables
$ .headers on
$ .mode column
$ SELECT * FROM objectives;
"""

import sqlite3

DB_FILE = "CAPTE_Objectives.db"

# === CONNECT TO DB ===
conn = sqlite3.connect(DB_FILE)
cur = conn.cursor()

# === CHECK AND ADD TYPE COLUMN IF NOT EXISTS ===
cur.execute("PRAGMA table_info(objectives)")
columns = [info[1] for info in cur.fetchall()]
if 'objective_type' not in columns:
    cur.execute("""
    ALTER TABLE objectives
    ADD COLUMN objective_type TEXT DEFAULT 'Program'
    """)
conn.commit()

# === CLASSIFY OBJECTIVES ===
# Enhanced keyword list to identify course-related objectives
course_keywords = [
    "curriculum includes content",
    "learning experiences in",
    "topics covered include",
    "content and learning experiences",
    "physical therapist professional curriculum includes",
    "instructional methods",
    "course content",
    "educational experiences",
    "clinical education",
    "biomedical sciences",
    "behavioral sciences",
    "major body systems",
    "interventions",
    "population health",
    "curriculum assessment",
    "teaching strategies",
    "syllabus content",
    "learning outcomes"
]

cur.execute("SELECT id, objective_text FROM objectives")
objectives = cur.fetchall()

for obj_id, text in objectives:
    text_lower = text.lower()
    if any(keyword in text_lower for keyword in course_keywords):
        cur.execute("""
        UPDATE objectives
        SET objective_type = 'Course'
        WHERE id = ?
        """, (obj_id,))

conn.commit()

# === COUNT AND PRINT SUMMARY ===
cur.execute("SELECT objective_type, COUNT(*) FROM objectives GROUP BY objective_type")
results = cur.fetchall()

print("Objectives classified:")
for typ, cnt in results:
    print(f" - {typ}: {cnt}")

conn.close()