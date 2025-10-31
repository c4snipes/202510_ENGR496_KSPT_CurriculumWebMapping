import * as functions from "firebase-functions";
import express from "express";
import cors from "cors";
import admin from "firebase-admin";


if (!admin.apps.length) {
  admin.initializeApp();
}
const db = admin.firestore();

const app = express();
app.use(cors({ origin: true }));

app.get("/courses", async (req, res) => {
  try {
    const snapshot = await db.collection("courses").get();
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/objectives", async (req, res) => {
  try {
    const snapshot = await db.collection("objectives").get();
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/standards", async (req, res) => {
  try {
    const snapshot = await db.collection("standards").get();
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export const api = functions.https.onRequest(app);
