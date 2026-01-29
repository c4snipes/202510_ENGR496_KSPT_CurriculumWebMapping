import json
import os
from google import genai
from google.genai import types
import time
from keys import API_KEY

# --- CONFIGURATION ---


# Input/Output Files

STANDARDS_FILE = "CAPTEAccreditation.json"

TRAINING_FILE = "CorrectlyMapped.json"
INPUT_FILE = "Courses.json"  
OUTPUT_FILE = "Final_Mapped_Output.json"
'''
TRAINING_FILE = "CorrectlyMapped.json"
INPUT_FILE = "Courses2.json"  
OUTPUT_FILE = "Final_Mapped_Output2.json"
'''
def load_json(path):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception as e:
        print(f"⚠️ Error loading {path}: {e}")
        return {}

def get_training_context(training_data):
    """Generates few-shot examples from your historical data."""
    examples_str = ""
    count = 0
    iterator = training_data if isinstance(training_data, list) else [training_data]

    for entry in iterator:
        for course_id, details in entry.items():
            if "Objectives" in details and isinstance(details["Objectives"], dict):
                for obj_id, obj_data in details["Objectives"].items():
                    # Safely access fields
                    desc = obj_data.get("Description", "")
                    # Handle if CAPTEStandards is list or string
                    stds = obj_data.get("CAPTEStandards", [])
                    stds_str = ", ".join(stds) if isinstance(stds, list) else str(stds)
                    
                    if desc and stds:
                        examples_str += f'Objective: "{desc}"\nMapped Standards: {stds_str}\n\n'
                        count += 1
                        if count >= 8: return examples_str
    return examples_str

def process_single_course(course_id, course_data, client, standards_ctx, examples_ctx, retries=3):
    """
    Sends one course to AI. Includes Retry logic for 429 errors.
    """
    objectives = course_data.get("Objectives", {})
    
    # --- CRITICAL FIX: skip empty objectives ---
    if not objectives:
        print(f"   (Skipping AI for {course_id} - No objectives found)")
        return {}

    prompt = f"""
    You are an expert in Physical Therapy Curriculum Mapping.
    
    ### TASK
    Map the following Course Objectives to:
    1. **Blooms Taxonomy Levels** (e.g., CL1, AL3, PL3).
    2. **CAPTE Accreditation Standards** based on the provided definitions.

    ### REFERENCE STANDARDS
    {standards_ctx}

    ### TRAINING EXAMPLES (Follow this mapping style)
    {examples_ctx}

    ### INPUT COURSE: {course_id} - {course_data.get('CourseName')}
    Objectives to Map:
    {json.dumps(objectives, indent=2)}

    ### OUTPUT REQUIREMENT
    Return a JSON object where the keys are the Objective IDs.
    The value must follow this EXACT structure:
    {{
      "ObjectiveID": {{
         "BloomsLevel": ["Code1"], 
         "Description": "Original Description",
         "CAPTEStandards": ["7A", "7D1..."]
      }}
    }}
    """

    for attempt in range(retries):
        try:
            response = client.models.generate_content(
                model='gemini-2.5-pro',
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json"
                )
            )
            return json.loads(response.text)
            
        except Exception as e:
            # Check for Rate Limit (429) or Overload (503)
            error_msg = str(e)
            if "429" in error_msg or "RESOURCE_EXHAUSTED" in error_msg:
                wait_time = 30 * (attempt + 1) # Progressive wait: 30s, 60s, 90s
                print(f"   ⚠️ Rate Limit hit for {course_id}. Pausing for {wait_time}s...")
                time.sleep(wait_time)
            else:
                print(f"   ❌ Error processing {course_id}: {e}")
                return {} # Fail gracefully for non-retryable errors
    
    print(f"   ❌ Failed to process {course_id} after {retries} attempts.")
    return {}

# --- MAIN EXECUTION ---
if __name__ == "__main__":
    client = genai.Client(api_key=API_KEY)

    print("1. Loading Data...")
    standards = load_json(STANDARDS_FILE)
    training = load_json(TRAINING_FILE)
    input_courses = load_json(INPUT_FILE)
    
    # Prepare Context (Limit size to prevent token errors)
    standards_ctx = json.dumps(standards)[:40000] 
    examples_ctx = get_training_context(training)
    
    final_output = {}

    print(f"2. Processing {len(input_courses)} Courses...")
    
    for i, (course_id, course_data) in enumerate(input_courses.items()):
        print(f"   Mapping {course_id} ({i+1}/{len(input_courses)})...")
        
        # 1. Process
        mapped_objectives = process_single_course(course_id, course_data, client, standards_ctx, examples_ctx)
        
        # 2. Save Result
        final_output[course_id] = {
            "Objectives": mapped_objectives,
            "CourseName": course_data.get("CourseName", ""),
            "CourseID": course_id
        }
        
        # --- CRITICAL FIX: FORCED DELAY ---
        # 10 seconds delay guarantees max 6 requests/minute. 
        # This keeps you safe from the 15 RPM free tier limit.
        time.sleep(10) 

    print("3. Saving to Final_Mapped_Output.json...")
    with open(OUTPUT_FILE, 'w', encoding='utf-8') as f:
        json.dump(final_output, f, indent=2)
        
    print("Done!")