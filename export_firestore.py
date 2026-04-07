import base64
import datetime as dt
import json
import os

import firebase_admin
from firebase_admin import credentials, firestore

TYPE_MARKER = "__firestore_type__"

try:
    from google.cloud.firestore_v1 import DocumentReference
except ImportError:  # pragma: no cover - defensive fallback
    DocumentReference = ()


def load_certificate_from_env():
    value = os.environ.get("FIREBASE_SERVICE_ACCOUNT")
    if not value:
        raise ValueError("The FIREBASE_SERVICE_ACCOUNT environment variable is missing.")

    trimmed = value.strip()
    if trimmed.startswith("{"):
        return credentials.Certificate(json.loads(trimmed))

    if os.path.exists(trimmed):
        return credentials.Certificate(trimmed)

    raise ValueError(
        "FIREBASE_SERVICE_ACCOUNT must contain raw JSON credentials or a path to a service account JSON file.",
    )


def encode_firestore_value(value):
    if isinstance(value, dt.datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=dt.timezone.utc)
        return {TYPE_MARKER: "timestamp", "value": value.isoformat()}

    if isinstance(value, bytes):
        return {
            TYPE_MARKER: "bytes",
            "value": base64.b64encode(value).decode("ascii"),
        }

    if isinstance(value, firestore.GeoPoint):
        return {
            TYPE_MARKER: "geopoint",
            "latitude": value.latitude,
            "longitude": value.longitude,
        }

    if DocumentReference and isinstance(value, DocumentReference):
        return {TYPE_MARKER: "document_reference", "path": value.path}

    if isinstance(value, list):
        return [encode_firestore_value(item) for item in value]

    if isinstance(value, dict):
        return {key: encode_firestore_value(item) for key, item in value.items()}

    return value


def export_firestore():
    cred = load_certificate_from_env()
    firebase_admin.initialize_app(cred)
    db = firestore.client()

    all_data = {}
    collections = db.collections()

    print("Starting export...")

    for collection in collections:
        coll_name = collection.id
        all_data[coll_name] = {}
        print(f"Fetching collection: {coll_name}")

        for doc in collection.stream():
            all_data[coll_name][doc.id] = encode_firestore_value(doc.to_dict())

    output_filename = "firestore_export.json"
    with open(output_filename, "w", encoding="utf-8") as f:
        json.dump(all_data, f, indent=2)

    print(f"Successfully exported to {output_filename}")


if __name__ == "__main__":
    export_firestore()
