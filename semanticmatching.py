import json
from sentence_transformers import SentenceTransformer
from sklearn.metrics.pairwise import cosine_similarity

# --- CONFIGURATION ---
THRESHOLD = 0.4 # Minimum score to consider a match (0.0 - 1.0)

# 1. Load Data from JSON
print("Loading JSON files...")
try:
    with open('courses.json', 'r') as f:
        courses_data = json.load(f)
    
    with open('accreditation.json', 'r') as f:
        accreditation_data = json.load(f)
except FileNotFoundError:
    print("ERROR: Please ensure 'courses.json' and 'accreditation.json' are in this folder.")
    exit()

# 2. Pre-process Data Lists
# We need to flatten the data to prepare it for the AI model
print("Preprocessing data...")

# Extract accreditation texts and IDs for the model
accred_texts = [item['objective_text'] for item in accreditation_data]
accred_ids = [item['objective_code'] for item in accreditation_data]

# 3. Load AI Model
print("Loading AI model...")
model = SentenceTransformer('all-MiniLM-L6-v2')

# 4. Generate Embeddings (The "Brain" of the operation)
# This converts the Accreditation Standards into vectors once (efficient)
print("Vectorizing accreditation standards...")
accred_embeddings = model.encode(accred_texts)

# 5. The Mapping Loop
print("Mapping courses...")
final_output = []

for course in courses_data:
    course_id = course.get('course_id', 'Unknown ID')
    course_name = course.get('course_name', 'Unknown Name')
    course_standards = course.get('standards', []) # Assumes 'standards' is a list of strings
    
    # If the course has no standards, skip it or log it
    if not course_standards:
        continue

    # Vectorize the standards for THIS specific course
    c_embeddings = model.encode(course_standards)
    
    # Compare this course's standards against ALL accreditation standards
    # This creates a similarity matrix for this specific course
    similarity_scores = cosine_similarity(c_embeddings, accred_embeddings)
    
    mapped_standards = []
    
    # Iterate through the results
    for i, c_std_text in enumerate(course_standards):
        # specific_scores is the list of matches for ONE course standard
        specific_scores = similarity_scores[i]
        
        # Find best match
        best_match_idx = specific_scores.argmax()
        best_score = specific_scores[best_match_idx]
        
        match_data = {
            "course_standard": c_std_text,
            "match_found": False
        }
        
        if best_score >= THRESHOLD:
            match_data["match_found"] = True
            match_data["accreditation_id"] = accred_ids[best_match_idx]
            match_data["accreditation_text"] = accred_texts[best_match_idx]
            match_data["confidence_score"] = float(round(best_score, 2)) # float() for JSON serializability
        
        mapped_standards.append(match_data)

    # Add the result to our final list
    final_output.append({
        "course_id": course_id,
        "course_name": course_name,
        "mappings": mapped_standards
    })

# 6. Save Output to JSON
print("Saving results to 'mapped_results.json'...")
with open('mapped_results.json', 'w') as f:
    json.dump(final_output, f, indent=4)

print("Done! Check 'mapped_results.json'.")