import { https } from "firebase-functions/v1";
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

    // Expand each course (include objective text)
    const data = await Promise.all(snapshot.docs.map(async (doc) => {
      const course = doc.data();

      // Fetch each linked objective
      const objectiveDetails = await Promise.all(
        (course.objectives || []).map(async (objId) => {
          const objRef = await db.collection("objectives").doc(objId).get();
          return objRef.exists ? objRef.data() : null;
        })
      );

      return {
        id: doc.id,
        ...course,
        objectives_expanded: objectiveDetails.filter(Boolean)
      };
    }));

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
    const snapshot = await db.collection("capte_standards").get();
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/course_objectives", async (req, res) => {
  try {
    const snapshot = await db.collection("course_objectives").get();
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export const api = https.onRequest(app);