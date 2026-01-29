// src/lib/api.ts
export const API_BASE = "https://us-central1-engr49x-kspt.cloudfunctions.net/api";

export async function fetchFromAPI<T>(endpoint: string, options?: RequestInit): Promise<T> {
  try {
    const url = `${API_BASE}${endpoint}`;
    console.log("📡 Fetching:", url); // Debug

    // Merge default headers with provided options
    const defaultOptions: RequestInit = {
      headers: {
        'Content-Type': 'application/json',
        ...options?.headers,
      },
      ...options,
    };

    const response = await fetch(url, defaultOptions);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error: any) {
    console.error("❌ API Fetch Error:", error);
    throw new Error(`Failed to fetch from API: ${error.message}`);
  }
}