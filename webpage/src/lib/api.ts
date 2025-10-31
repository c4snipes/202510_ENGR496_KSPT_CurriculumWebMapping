// src/lib/api.ts
export const API_BASE = "https://us-central1-engr49x-kspt.cloudfunctions.net/api";

export async function fetchFromAPI<T>(endpoint: string): Promise<T> {
  try {
    const url = `${API_BASE}${endpoint}`;
    console.log("📡 Fetching:", url); // Debug
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error: any) {
    console.error("❌ API Fetch Error:", error);
    throw new Error(`Failed to fetch from API: ${error.message}`);
  }
}
