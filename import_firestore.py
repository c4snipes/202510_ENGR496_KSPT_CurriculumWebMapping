import argparse
import base64
import datetime as dt
import json
import os

import firebase_admin
from firebase_admin import credentials, firestore

TYPE_MARKER = "__firestore_type__"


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


def decode_firestore_value(value, db):
    if isinstance(value, list):
        return [decode_firestore_value(item, db) for item in value]

    if isinstance(value, dict):
        marker = value.get(TYPE_MARKER)
        if marker == "timestamp":
            return dt.datetime.fromisoformat(value["value"])
        if marker == "bytes":
            return base64.b64decode(value["value"])
        if marker == "geopoint":
            return firestore.GeoPoint(value["latitude"], value["longitude"])
        if marker == "document_reference":
            return db.document(value["path"])
        return {key: decode_firestore_value(item, db) for key, item in value.items()}

    return value


def parse_args():
    parser = argparse.ArgumentParser(
        description="Restore a Firestore JSON export created by export_firestore.py.",
    )
    parser.add_argument(
        "--file",
        default="firestore_export.json",
        help="Path to the backup file. Defaults to firestore_export.json.",
    )
    parser.add_argument(
        "--collection",
        action="append",
        dest="collections",
        help="Restore only the named collection. Repeat to restore multiple collections.",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Actually write to Firestore. Without this flag, the script performs a dry run only.",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=400,
        help="Number of writes per batch commit. Defaults to 400.",
    )
    return parser.parse_args()


def main():
    args = parse_args()

    with open(args.file, "r", encoding="utf-8") as handle:
        backup = json.load(handle)

    selected_collections = set(args.collections or backup.keys())
    missing_collections = [name for name in selected_collections if name not in backup]
    if missing_collections:
        raise ValueError(
            f"Collections not found in backup file: {', '.join(sorted(missing_collections))}",
        )

    total_docs = sum(len(backup[name]) for name in selected_collections)
    target = os.environ.get("FIRESTORE_EMULATOR_HOST", "production Firestore")

    print(f"Restore target: {target}")
    print(f"Backup file: {args.file}")
    print(f"Collections: {', '.join(sorted(selected_collections))}")
    print(f"Documents to upsert: {total_docs}")

    if not args.apply:
        print("Dry run only. Re-run with --apply to write data.")
        return

    cred = load_certificate_from_env()
    firebase_admin.initialize_app(cred)
    db = firestore.client()

    batch = db.batch()
    pending = 0
    restored = 0

    for collection_name in sorted(selected_collections):
        docs = backup.get(collection_name, {})
        print(f"Restoring collection: {collection_name} ({len(docs)} docs)")

        for doc_id, payload in docs.items():
            decoded = decode_firestore_value(payload, db)
            batch.set(db.collection(collection_name).doc(doc_id), decoded)
            pending += 1
            restored += 1

            if pending >= args.batch_size:
                batch.commit()
                batch = db.batch()
                pending = 0

    if pending:
        batch.commit()

    print(f"Restore complete. Upserted {restored} documents.")


if __name__ == "__main__":
    main()
