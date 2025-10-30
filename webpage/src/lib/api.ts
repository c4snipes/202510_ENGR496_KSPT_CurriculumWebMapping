// src/lib/api.ts
import { API_BASE_URL } from "./config";

// Define endpoint as a string parameter
export async function fetchFromAPI(endpoint: string): Promise<any[]> {
  try {
    const response = await fetch(`${API_BASE_URL}${endpoint}`);
    if (!response.ok) throw new Error(`API error: ${response.status}`);
    return await response.json();
  } catch (err) {
    console.error("Fetch failed:", err);
    return [];
  }
}
