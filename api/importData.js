import admin from "firebase-admin";
import fs from "fs";
import csv from "csv-parser";
import pdf from "pdf-parse";

// === Load Firebase Admin Key from GitHub Secret ===
if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
  console.error("❌ FIREBASE_SERVICE_ACCOUNT not found in environment variables.");
  process.exit(1);
}

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();

// === File paths ===
const CSV_PATH = "./data/Redistribute4CSVfile2025CAPTE.csv";
const PDF_PATH = "./data/2024-capte-pt-standards-required-elements.pdf";

// === Helper functions ===

// Parse PDF text and extract CAPTE standards/descriptions
async function extractStandardsFromPDF() {
  const pdfBuffer = fs.readFileSync(PDF_PATH);
  const data = await pdf(pdfBuffer);
  const text = data.text;

  // Match patterns like "7D1. Some description..."
  const regex = /(\b7[A-D]\d+[A-Za-z]*)([\s\S]*?)(?=\b7[A-D]\d+|$)/g;
  const standards = {};
  let match;

  while ((match = regex.exec(text)) !== null) {
    const code = match[1].trim();
    const desc = match[2].replace(/\s+/g, " ").trim();
    standards[code] = desc;
  }

  console.log(`✅ Extracted ${Object.keys(standards).length} standards from PDF`);
  return standards;
}

// Parse CSV and build Firestore-ready data
async function parseCSV(standardsMap) {
  const courses = {};
  const objectives = [];
  const standards = {};

  return new Promise((resolve, reject) => {
    fs.createReadStream(CSV_PATH)
      .pipe(csv())
      .on("data", (row) => {
        const courseCode = row["7D1C4"]?.trim() || row["Course Code"]?.trim();
        const semester = row["Timeline"]?.trim();
        const courseName = row["Course Name"]?.trim();
        const objNumber = row["Course Objective #"]?.trim();
        const objText = row["Course Objective"]?.trim();

        // Collect Bloom levels
        const blooms = Object.values(row)
          .filter((v) => typeof v === "string" && v.match(/^[A-Z]{1,2}\d?$/))
          .map((v) => v.trim());

        // Extract CAPTE standards (like 7B1, 7C2, etc.)
        const capteCodes = Object.values(row)
          .filter((v) => typeof v === "string" && v.match(/^7[A-D]\d+[A-Za-z]*$/))
          .map((v) => v.trim());

        if (!courseCode || !objNumber) return;

        // Create course entry
        if (!courses[courseCode]) {
          courses[courseCode] = {
            code: courseCode,
            name: courseName,
            semester: semester,
            objectives: [],
            linked_standards: new Set()
          };
        }

        // Add objective
        const objectiveId = `${courseCode}_${objNumber}`;
        const objectiveData = {
          id: objectiveId,
          course_code: courseCode,
          course_name: courseName,
          objective_number: parseInt(objNumber),
          objective_text: objText,
          bloom_levels: blooms,
          linked_standards: capteCodes
        };
        objectives.push(objectiveData);

        // Link objectives to course
        courses[courseCode].objectives.push(objectiveId);
        capteCodes.forEach((code) => courses[courseCode].linked_standards.add(code));

        // Add standards
        capteCodes.forEach((code) => {
          if (!standards[code]) {
            standards[code] = {
              code,
              description: standardsMap[code] || "Description not found in PDF.",
              linked_courses: new Set(),
              linked_objectives: new Set()
            };
          }
          standards[code].linked_courses.add(courseCode);
          standards[code].linked_objectives.add(objectiveId);
        });
      })
      .on("end", () => {
        // Convert Sets to Arrays
        Object.values(courses).forEach((c) => (c.linked_standards = [...c.linked_standards]));
        Object.values(standards).forEach((s) => {
          s.linked_courses = [...s.linked_courses];
          s.linked_objectives = [...s.linked_objectives];
        });
        resolve({ courses, objectives, standards });
      })
      .on("error", reject);
  });
}

// === Upload data to Firestore ===
async function uploadToFirestore(data) {
  console.log("🚀 Uploading to Firestore...");

  const batch = db.batch();

  // Upload courses
  Object.values(data.courses).forEach((c) => {
    const ref = db.collection("courses").doc(c.code);
    batch.set(ref, c);
  });

  // Upload objectives
  data.objectives.forEach((o) => {
    const ref = db.collection("objectives").doc(o.id);
    batch.set(ref, o);
  });

  // Upload standards
  Object.values(data.standards).forEach((s) => {
    const ref = db.collection("standards").doc(s.code);
    batch.set(ref, s);
  });

  await batch.commit();
  console.log("✅ All data uploaded successfully!");
}

// === Run Import ===
(async () => {
  try {
    console.log("📦 Starting Firestore import...");
    const standardsMap = await extractStandardsFromPDF();
    const parsedData = await parseCSV(standardsMap);
    await uploadToFirestore(parsedData);
    console.log("🎉 Firestore import complete!");
  } catch (err) {
    console.error("❌ Error:", err);
  }
})();
