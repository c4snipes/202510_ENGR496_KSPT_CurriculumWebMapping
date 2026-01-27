<script context="module" lang="ts">
import { doc, getDoc } from "firebase/firestore";
import { db } from "$lib/firebase";

export async function fetchStandardsByIds(ids: string[]) {
  if (!ids?.length) return [];

  const snapshots = await Promise.all(
    ids.map((id) => getDoc(doc(db, "standards", id)))
  );

  return snapshots
    .filter((snap) => snap.exists())
    .map((snap) => ({
      id: snap.id,
      ...snap.data()
    }));
}
</script>
