# This program will create a json file based on a spreadsheet uploaded with course objectives. import csv
import json
from collections import defaultdict
import csv
INPUT_CSV = "sample - Sheet1.csv"
OUTPUT_JSON = "courses.json"

courses = {}

with open(INPUT_CSV, newline="", encoding="utf-8") as csvfile:
    reader = csv.DictReader(csvfile)

    for row in reader:
        course_code = row["Course Code"]

        # Initialize course if it doesn't exist yet
        if course_code not in courses:
            courses[course_code] = {
                "Objectives": {},
                "Timeline": row["Semester"],
                "Year": int(row["Year"]),
                "CourseName": row["Course Name"],
                "CourseID": row["Course Code"]
            }

        # Automatically assign sequential objective numbers starting at 1 for each course
        obj_num = len(courses[course_code]["Objectives"]) + 1

        courses[course_code]["Objectives"][obj_num] = {
            "BloomsLevel": [],  # intentionally empty
            "Description": row["Course Objective"]
        }

# Write JSON output
with open(OUTPUT_JSON, "w", encoding="utf-8") as jsonfile:
    json.dump(courses, jsonfile, indent=2)

print(f"JSON file successfully created: {OUTPUT_JSON}")
