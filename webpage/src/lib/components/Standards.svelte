<script context="module" lang="ts">
import { doc, getDoc, type DocumentSnapshot, type DocumentData } from "firebase/firestore/lite";
import { db } from "$lib/firebase";

export async function fetchStandardsByIds(ids: string[]) {
  if (!ids?.length) return [];

  const snapshots = await Promise.all(
    ids.map((id) => getDoc(doc(db, "standards", id)))
  );

  return snapshots
    .filter((snap: DocumentSnapshot<DocumentData>) => snap.exists())
    .map((snap: DocumentSnapshot<DocumentData>) => ({
      id: snap.id,
      ...snap.data()
    }));
}
</script>

