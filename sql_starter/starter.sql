-- KSPT Database Schema

-- Drop existing tables (optional safety reset)
DROP TABLE IF EXISTS Evidence CASCADE;
DROP TABLE IF EXISTS CourseAccreditation CASCADE;
DROP TABLE IF EXISTS AccreditationReq CASCADE;
DROP TABLE IF EXISTS Course CASCADE;
DROP TABLE IF EXISTS Users CASCADE;

-- Users Table

CREATE TABLE Users (
    id SERIAL PRIMARY KEY,
    gmail VARCHAR(255) NOT NULL UNIQUE,
    password TEXT NOT NULL,
    edit_access BOOLEAN DEFAULT FALSE
  
);


-- Course Table

CREATE TABLE Course (
    course_id SERIAL PRIMARY KEY,
    course_name VARCHAR(255) NOT NULL,
    year INT,
    semester VARCHAR(50)
);


-- Accreditation Requirements Table

CREATE TABLE AccreditationReq (
    accreditation_id SERIAL PRIMARY KEY,
    req VARCHAR(255) NOT NULL,
    description TEXT
);


-- Course Accreditation Table

CREATE TABLE CourseAccreditation (
    course_id INT NOT NULL,
    accreditation_id INT NOT NULL,
    req VARCHAR(255),
    PRIMARY KEY (course_id, accreditation_id),
    FOREIGN KEY (course_id) REFERENCES Course(course_id) ON DELETE CASCADE,
    FOREIGN KEY (accreditation_id) REFERENCES AccreditationReq(accreditation_id) ON DELETE CASCADE
);


-- Evidence Table

CREATE TABLE Evidence (
    evidence_id SERIAL PRIMARY KEY,
    course_id INT NOT NULL,
    accreditation_id INT NOT NULL,
    document_path TEXT,
    FOREIGN KEY (course_id) REFERENCES Course(course_id) ON DELETE CASCADE,
    FOREIGN KEY (accreditation_id) REFERENCES AccreditationReq(accreditation_id) ON DELETE CASCADE
);


-- Sample Data (Optional)

INSERT INTO Users (gmail, password, edit_access)
VALUES ('admin@example.com', 'encryptedpass', TRUE);

INSERT INTO Course (course_name, year, semester)
VALUES ('CSCI 101 - Intro to Programming', 2025, 'Fall');

INSERT INTO AccreditationReq (req, description)
VALUES ('ABET-Criterion-3', 'Demonstrates student learning outcomes');

INSERT INTO CourseAccreditation (course_id, accreditation_id, req)
VALUES (1, 1, 'ABET-Criterion-3');

INSERT INTO Evidence (course_id, accreditation_id, document_path)
VALUES (1, 1, '/uploads/evidence1.pdf');