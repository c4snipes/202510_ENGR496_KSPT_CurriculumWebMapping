// --- Tab Switching Logic ---

// Get tab buttons and content containers
const tabAccreditation = document.getElementById("tab-accreditation");
const tabCourse = document.getElementById("tab-course");

const accreditationContent = document.getElementById("accreditation-content");
const courseContent = document.getElementById("course-content");

// Function to activate a tab and hide the other
function switchTab(activeTab) {
    // Reset both buttons
    tabAccreditation.classList.remove("active");
    tabCourse.classList.remove("active");

    // Hide both contents
    accreditationContent.classList.remove("active");
    courseContent.classList.remove("active");

    // Activate selected tab and content
    if (activeTab === "accreditation") {
        tabAccreditation.classList.add("active");
        accreditationContent.classList.add("active");
    } else if (activeTab === "course") {
        tabCourse.classList.add("active");
        courseContent.classList.add("active");
    }
}

// --- Event Listeners for Buttons ---
tabAccreditation.addEventListener("click", () => switchTab("accreditation"));
tabCourse.addEventListener("click", () => switchTab("course"));
