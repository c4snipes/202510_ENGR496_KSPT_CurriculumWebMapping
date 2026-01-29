import * as functions from "firebase-functions/v1";
import express from "express";
import cors from "cors";
import admin from "firebase-admin";
import { GoogleGenerativeAI } from "@google/generative-ai";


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
const genAI = new GoogleGenerativeAI(functions.config().gemini.key);

// Callable Cloud Function
export const runAiMapping = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError(
      "unauthenticated",
      "Authentication required"
    );
  }

  const { objectiveId } = data;
  if (!objectiveId) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "objectiveId is required"
    );
  }

  // Fetch the objective
  const objSnap = await db.collection("objectives").doc(objectiveId).get();
  if (!objSnap.exists) {
    throw new functions.https.HttpsError("not-found", "Objective not found");
  }
  const objective = objSnap.data();

  // Guard: do not overwrite human-finalized mappings
  const finalSnap = await db.collection("finalMappings").doc(objectiveId).get();
  if (finalSnap.exists && finalSnap.data().source === "human") {
    return { skipped: true };
  }

  // Run Gemini AI mapping
  const aiResult = await runGeminiMapping(objective.text);

  // Save AI output to Firestore
  await db.collection("aiMappings").doc(objectiveId).set({
    ...aiResult,
    generatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  return { success: true };
});

// Helper function: Gemini call
async function runGeminiMapping(objectiveText) {
  const model = genAI.getGenerativeModel({
    model: "gemini-2.5-pro",
  });

  const prompt = `
You are an expert in accreditation mapping.

Map the following course objective to the most relevant CAPTE standard.

Return ONLY valid JSON:
{
  "standardId": "CAPTE_7D",
  "confidence": 0.0-1.0,
  "rationale": "short explanation"
}

Objective:
"${objectiveText}"
`;

  const result = await model.generateContent(prompt);
  const responseText = result.response.text();

  let parsed;
  try {
    parsed = JSON.parse(responseText);
  } catch (e) {
    console.error("Gemini raw output:", responseText);
    throw new Error("Gemini returned invalid JSON");
  }

  return {
    standardId: parsed.standardId,
    confidence: parsed.confidence,
    rationale: parsed.rationale,
    model: "gemini-2.5-pro",
    promptVersion: "v1",
  };
}