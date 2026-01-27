import firebase_admin
from firebase_admin import credentials, firestore
import json
import os

def export_firestore():
    # 1. Load the Service Account from the Environment Variable
    service_account_json = os.environ.get('FIREBASE_SERVICE_ACCOUNT')
    
    if not service_account_json:
        raise ValueError("The FIREBASE_SERVICE_ACCOUNT environment variable is missing.")

    # Parse the JSON string into a dictionary
    cert_dict = json.loads(service_account_json)
    
    # Initialize Firebase using the dictionary
    cred = credentials.Certificate(cert_dict)
    firebase_admin.initialize_app(cred)
    
    db = firestore.client()
    
    # 2. Start the Export
    all_data = {}
    collections = db.collections()
    
    print("Starting export...")
    
    for collection in collections:
        coll_name = collection.id
        all_data[coll_name] = {}
        print(f"Fetching collection: {coll_name}")
        
        docs = collection.stream()
        for doc in docs:
            all_data[coll_name][doc.id] = doc.to_dict()
            
    # 3. Save to a file
    output_filename = 'firestore_export.json'
    with open(output_filename, 'w', encoding='utf-8') as f:
        json.dump(all_data, f, indent=2, default=str)
        
    print(f"Successfully exported to {output_filename}")

if __name__ == "__main__":
    export_firestore()
