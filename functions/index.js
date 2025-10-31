import express from "express";
import cors from "cors";
import admin from "firebase-admin";
import { onRequest } from "firebase-functions/v2/https";

// Initialize Firebase Admin once
if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();
const app = express();

// Allow all origins (for your web app)
app.use(cors({ origin: true }));
app.use(express.json());

// === ROUTES ===

// Example route for accreditation data
app.get("/accreditations", async (req, res) => {
  try {
    const snapshot = await db.collection("accreditation_data").get();
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// Export the app for Firebase Functions
export const api = onRequest(app);
