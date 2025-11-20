## 🟡 High Priority: Firebase Data Quality Issues

### 1. Fix 7C3 Description
**Problem:** 7C3 contains text that belongs in 7D introduction

**Current 7C3 ends with:**
```
For each of the following 7D Elements:
• Describe where the content is presented in the curriculum...
• Provide two to five examples of course objectives...
• Describe outcomes data...
```

**Fix:**
- [ ] Move this text from end of 7C3 to beginning of 7D
- [ ] 7C3 should end with "...health care environment."
- [ ] 7D should start with "For each of the following 7D Elements:..."

---

### 2. Split 7D10 into Sub-codes
**Problem:** 7D10 has bullets that should be separate standards (7D10A-7D10H)

**Current Structure:**
```
7D10: "Select and perform physical therapy interventions..."
  • Cardiovascular conditions
  • Pulmonary conditions
  • Neurological conditions
  • Musculoskeletal conditions
  • Integumentary and lymphatic conditions
  • Metabolic conditions
  • Human development
  • Pain and pain experiences
```

**Required Structure:**
- [ ] **7D10**: "Select and perform physical therapy interventions for each of the following to achieve patient and client goals and outcomes:"
- [ ] **7D10A**: "Cardiovascular conditions"
- [ ] **7D10B**: "Pulmonary conditions"
- [ ] **7D10C**: "Neurological conditions"
- [ ] **7D10D**: "Musculoskeletal conditions"
- [ ] **7D10E**: "Integumentary and lymphatic conditions"
- [ ] **7D10F**: "Metabolic conditions"
- [ ] **7D10G**: "Human development"
- [ ] **7D10H**: "Pain and pain experiences"

---

### 3. Fix 7D10A-7D10H Descriptions
**Problem:** These currently show "Description not found in PDF"

**Fix:**
- [ ] Remove existing 7D10A-7D10H entries that say "Description not found"
- [ ] Create proper 7D10A-7D10H entries using bullets from 7D10 (see above)

---

## 🟢 Nice to Have: Additional Improvements

### Add Missing Standards 1A-6H
**Current:** Firebase only has Section 7 (7B1-7D25)  
**Goal:** Add all 91 CAPTE standards (1A through 7D25)

**Action Items:**
- [ ] Parse all standards from PDF using `Accreditation_Objective_Parser.py`
- [ ] Upload standards 1A-6H to Firebase Realtime Database
- [ ] Ensure all standards have `objective_type: "Program"`
- [ ] Verify website displays all standards correctly
---

