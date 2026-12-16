const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const multer = require("multer");
const nodemailer = require("nodemailer");
const QRCode = require("qrcode");
const bwipjs = require("bwip-js");
const { createDatabase, findDatabaseSettings } = require("./database");
const { createZip, csv, safeFileName, nasSettings, uploadToNas } = require("./nas-archive");
const { calculateStanding, checkInStatus, isWithinTimeWindow, saturdayCount, sessionSaturdayCount } = require("./attendance-policy");
const { holidayName } = require("./session-calendar");

const demoAccounts = {
  student: { username: "demo.student", role: "student" },
  facilitator: { username: "demo.facilitator", role: "facilitator" },
  admin: { username: "demo.admin", role: "admin" }
};

const defaultSessionSchedule = {
  checkInStart: "07:30",
  onTimeUntil: "08:00",
  checkOutStart: "10:30",
  checkOutEnd: "11:00"
};
const firstSemesterStartDate = "2026-06-22";

const app = express();
const port = Number(process.env.PORT || 3000);
const timeZone = process.env.TIME_ZONE || "Asia/Manila";
// Vercel functions can only write to /tmp, which is temporary: data is lost when an instance is recycled.
const dataDirectory = process.env.DATA_DIR ||
  (process.env.VERCEL ? path.join("/tmp", "nstp-data") : path.join(__dirname, "data"));
fs.mkdirSync(dataDirectory, { recursive: true });
const databasePath = path.join(dataDirectory, "attendance.sqlite");
const uploadDirectory = path.join(dataDirectory, "uploads");
fs.mkdirSync(uploadDirectory, { recursive: true });
const databaseSettings = findDatabaseSettings(process.env, databasePath);
// Without a shared database (Supabase or Turso), each Vercel instance has its own temporary copy:
// sign-ins and changes made on one instance are unknown to the others.
const temporaryStorage = Boolean(process.env.VERCEL) && databaseSettings.kind === "sqlite";
let db;

async function tableColumnNames(table) {
  return new Set((await db.prepare(`PRAGMA table_info(${table})`).all()).map((column) => column.name));
}

const programSchema = `
  CREATE TABLE IF NOT EXISTS custom_programs (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL
  );
`;
// Keep existing access. Older sections with more than two staff need an admin
// to confirm the pair in Sections before any additional assignment is allowed.
const staffingMigration = `
  WITH ranked AS (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY section_id ORDER BY id) AS position_number
    FROM users u WHERE role = 'facilitator' AND section_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM users f WHERE f.section_id = u.section_id AND f.facilitator_slot IS NOT NULL)
  )
  UPDATE users SET facilitator_slot = CASE WHEN ranked.position_number = 1 THEN 'primary' ELSE 'substitute' END
    FROM ranked WHERE users.id = ranked.id AND ranked.position_number <= 2;
  CREATE UNIQUE INDEX IF NOT EXISTS section_facilitator_slot ON users(section_id, facilitator_slot)
    WHERE role = 'facilitator' AND section_id IS NOT NULL;
`;
const schema = `
  ${programSchema}
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'facilitator', 'student')),
    program TEXT NOT NULL DEFAULT 'CWTS',
    section_id INTEGER REFERENCES sections(id),
    qr_token TEXT UNIQUE,
    student_number TEXT,
    last_name TEXT,
    first_name TEXT,
    middle_name TEXT,
    name_suffix TEXT,
    course TEXT,
    year_level INTEGER,
    category TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sections (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_date TEXT NOT NULL,
    semester INTEGER NOT NULL DEFAULT 1 CHECK (semester IN (1, 2)),
    check_in TEXT,
    check_out TEXT,
    status TEXT NOT NULL CHECK (status IN ('present', 'late')),
    voided_at TEXT,
    voided_by_user_id INTEGER REFERENCES users(id),
    UNIQUE(user_id, session_date)
  );
  CREATE TABLE IF NOT EXISTS attendance_void_requests (
    id INTEGER PRIMARY KEY,
    attendance_id INTEGER NOT NULL REFERENCES attendance(id) ON DELETE CASCADE,
    requested_by_user_id INTEGER NOT NULL REFERENCES users(id),
    requested_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by_user_id INTEGER REFERENCES users(id),
    reviewed_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_pending_void_request_per_attendance
    ON attendance_void_requests(attendance_id) WHERE status = 'pending';
  CREATE TABLE IF NOT EXISTS session_schedules (
    session_date TEXT NOT NULL,
    program TEXT NOT NULL DEFAULT 'CWTS',
    check_in_start TEXT NOT NULL,
    on_time_until TEXT NOT NULL,
    check_out_start TEXT NOT NULL,
    check_out_end TEXT NOT NULL,
    PRIMARY KEY (session_date, program)
  );
  CREATE TABLE IF NOT EXISTS session_calendar (
    session_date TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('no_session', 'session')),
    reason TEXT,
    updated_by_name TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS program_transfer_requests (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_program TEXT NOT NULL,
    to_program TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    created_at TEXT NOT NULL,
    reviewed_by_user_id INTEGER,
    reviewed_by_name TEXT,
    reviewed_at TEXT,
    review_note TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_pending_program_transfer
    ON program_transfer_requests(user_id) WHERE status = 'pending';
  CREATE TABLE IF NOT EXISTS program_transfer_files (
    transfer_id INTEGER NOT NULL REFERENCES program_transfer_requests(id) ON DELETE CASCADE,
    file_id INTEGER NOT NULL UNIQUE REFERENCES stored_files(id) ON DELETE CASCADE,
    PRIMARY KEY (transfer_id, file_id)
  );
  CREATE TABLE IF NOT EXISTS facilitator_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    bio TEXT NOT NULL DEFAULT '',
    contact TEXT NOT NULL DEFAULT '',
    availability TEXT NOT NULL DEFAULT '',
    photo_file_id INTEGER REFERENCES stored_files(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS assignments (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    instructions TEXT NOT NULL,
    open_date TEXT,
    due_date TEXT,
    section_id INTEGER REFERENCES sections(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    archived_at TEXT
  );
  CREATE TABLE IF NOT EXISTS submissions (
    id INTEGER PRIMARY KEY,
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(assignment_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS stored_files (
    id INTEGER PRIMARY KEY,
    owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    storage_name TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    content BLOB
  );
  CREATE TABLE IF NOT EXISTS assignment_files (
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    file_id INTEGER NOT NULL UNIQUE REFERENCES stored_files(id) ON DELETE CASCADE,
    PRIMARY KEY (assignment_id, file_id)
  );
  CREATE TABLE IF NOT EXISTS submission_history (
    id INTEGER PRIMARY KEY,
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    submitted_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS submission_files (
    submission_id INTEGER NOT NULL REFERENCES submission_history(id) ON DELETE CASCADE,
    file_id INTEGER NOT NULL UNIQUE REFERENCES stored_files(id) ON DELETE CASCADE,
    PRIMARY KEY (submission_id, file_id)
  );
  CREATE TABLE IF NOT EXISTS excuse_requests (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_date TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at TEXT NOT NULL,
    reviewed_by_user_id INTEGER REFERENCES users(id),
    reviewed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS excuse_files (
    excuse_id INTEGER NOT NULL REFERENCES excuse_requests(id) ON DELETE CASCADE,
    file_id INTEGER NOT NULL UNIQUE REFERENCES stored_files(id) ON DELETE CASCADE,
    PRIMARY KEY (excuse_id, file_id)
  );
  CREATE TABLE IF NOT EXISTS account_setup_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mobile_scan_events (
    event_id TEXT PRIMARY KEY,
    scanner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS scanner_permissions (
    section_id INTEGER PRIMARY KEY REFERENCES sections(id) ON DELETE CASCADE,
    student_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    granted_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL,
    actor_user_id INTEGER,
    actor_name TEXT,
    actor_role TEXT,
    action TEXT NOT NULL,
    details TEXT
  );
  CREATE TABLE IF NOT EXISTS archive_exports (
    id INTEGER PRIMARY KEY,
    assignment_id INTEGER,
    title TEXT NOT NULL,
    file_name TEXT NOT NULL,
    destination TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    created_by_name TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS users_username_lower ON users (LOWER(username));
`;

// The same tables for PostgreSQL (Supabase). Timestamps stay text in the format SQLite uses
// ("YYYY-MM-DD HH:MM:SS", UTC) so the rest of the app works the same on both databases.
const postgresTimestamp = "to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')";
const postgresTables = [
  "custom_programs",
  "sections", "users", "attendance", "attendance_void_requests", "session_schedules", "session_calendar", "assignments",
  "submissions", "stored_files", "assignment_files", "submission_history", "submission_files",
  "excuse_requests", "excuse_files", "account_setup_tokens", "sessions", "scanner_permissions",
  "audit_log", "archive_exports", "mobile_scan_events", "program_transfer_requests", "program_transfer_files", "facilitator_profiles"
];
const postgresSchema = `
  ${programSchema}
  CREATE TABLE IF NOT EXISTS sections (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'facilitator', 'student')),
    program TEXT NOT NULL DEFAULT 'CWTS',
    section_id INTEGER REFERENCES sections(id),
    qr_token TEXT UNIQUE,
    student_number TEXT,
    last_name TEXT,
    first_name TEXT,
    middle_name TEXT,
    name_suffix TEXT,
    course TEXT,
    year_level INTEGER,
    category TEXT,
    created_at TEXT NOT NULL DEFAULT ${postgresTimestamp}
  );
  CREATE INDEX IF NOT EXISTS users_username_lower ON users (LOWER(username));
  ALTER TABLE users ADD COLUMN IF NOT EXISTS student_number TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS middle_name TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS name_suffix TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS course TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS year_level INTEGER;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS category TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS facilitator_slot TEXT;
  ${staffingMigration}
  ALTER TABLE users DROP CONSTRAINT IF EXISTS users_program_check;
  CREATE UNIQUE INDEX IF NOT EXISTS users_student_number ON users (student_number);
  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_date TEXT NOT NULL,
    semester INTEGER NOT NULL DEFAULT 1 CHECK (semester IN (1, 2)),
    check_in TEXT,
    check_out TEXT,
    status TEXT NOT NULL CHECK (status IN ('present', 'late')),
    voided_at TEXT,
    voided_by_user_id INTEGER REFERENCES users(id),
    UNIQUE(user_id, session_date)
  );
  CREATE TABLE IF NOT EXISTS attendance_void_requests (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    attendance_id INTEGER NOT NULL REFERENCES attendance(id) ON DELETE CASCADE,
    requested_by_user_id INTEGER NOT NULL REFERENCES users(id),
    requested_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by_user_id INTEGER REFERENCES users(id),
    reviewed_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_pending_void_request_per_attendance
    ON attendance_void_requests(attendance_id) WHERE status = 'pending';
  CREATE TABLE IF NOT EXISTS session_schedules (
    session_date TEXT NOT NULL,
    program TEXT NOT NULL DEFAULT 'CWTS',
    check_in_start TEXT NOT NULL,
    on_time_until TEXT NOT NULL,
    check_out_start TEXT NOT NULL,
    check_out_end TEXT NOT NULL,
    PRIMARY KEY (session_date, program)
  );
  ALTER TABLE session_schedules DROP CONSTRAINT IF EXISTS session_schedules_program_check;
  CREATE TABLE IF NOT EXISTS session_calendar (
    session_date TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('no_session', 'session')),
    reason TEXT,
    updated_by_name TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS program_transfer_requests (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_program TEXT NOT NULL,
    to_program TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    created_at TEXT NOT NULL,
    reviewed_by_user_id INTEGER,
    reviewed_by_name TEXT,
    reviewed_at TEXT,
    review_note TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_pending_program_transfer
    ON program_transfer_requests(user_id) WHERE status = 'pending';
  CREATE TABLE IF NOT EXISTS assignments (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    title TEXT NOT NULL,
    instructions TEXT NOT NULL,
    open_date TEXT,
    due_date TEXT,
    section_id INTEGER REFERENCES sections(id),
    created_at TEXT NOT NULL DEFAULT ${postgresTimestamp}
  );
  ALTER TABLE assignments ADD COLUMN IF NOT EXISTS archived_at TEXT;
  CREATE TABLE IF NOT EXISTS submissions (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    submitted_at TEXT NOT NULL DEFAULT ${postgresTimestamp},
    UNIQUE(assignment_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS stored_files (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    storage_name TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    content BYTEA
  );
  CREATE TABLE IF NOT EXISTS program_transfer_files (
    transfer_id INTEGER NOT NULL REFERENCES program_transfer_requests(id) ON DELETE CASCADE,
    file_id INTEGER NOT NULL UNIQUE REFERENCES stored_files(id) ON DELETE CASCADE,
    PRIMARY KEY (transfer_id, file_id)
  );
  CREATE TABLE IF NOT EXISTS facilitator_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    bio TEXT NOT NULL DEFAULT '',
    contact TEXT NOT NULL DEFAULT '',
    availability TEXT NOT NULL DEFAULT '',
    photo_file_id INTEGER REFERENCES stored_files(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS assignment_files (
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    file_id INTEGER NOT NULL UNIQUE REFERENCES stored_files(id) ON DELETE CASCADE,
    PRIMARY KEY (assignment_id, file_id)
  );
  CREATE TABLE IF NOT EXISTS submission_history (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    submitted_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS submission_files (
    submission_id INTEGER NOT NULL REFERENCES submission_history(id) ON DELETE CASCADE,
    file_id INTEGER NOT NULL UNIQUE REFERENCES stored_files(id) ON DELETE CASCADE,
    PRIMARY KEY (submission_id, file_id)
  );
  CREATE TABLE IF NOT EXISTS excuse_requests (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_date TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at TEXT NOT NULL,
    reviewed_by_user_id INTEGER REFERENCES users(id),
    reviewed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS excuse_files (
    excuse_id INTEGER NOT NULL REFERENCES excuse_requests(id) ON DELETE CASCADE,
    file_id INTEGER NOT NULL UNIQUE REFERENCES stored_files(id) ON DELETE CASCADE,
    PRIMARY KEY (excuse_id, file_id)
  );
  CREATE TABLE IF NOT EXISTS account_setup_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    expires_at BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mobile_scan_events (
    event_id TEXT PRIMARY KEY,
    scanner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS scanner_permissions (
    section_id INTEGER PRIMARY KEY REFERENCES sections(id) ON DELETE CASCADE,
    student_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    granted_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    granted_at TEXT NOT NULL DEFAULT ${postgresTimestamp}
  );
  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    created_at TEXT NOT NULL,
    actor_user_id INTEGER,
    actor_name TEXT,
    actor_role TEXT,
    action TEXT NOT NULL,
    details TEXT
  );
  CREATE TABLE IF NOT EXISTS archive_exports (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    assignment_id INTEGER,
    title TEXT NOT NULL,
    file_name TEXT NOT NULL,
    destination TEXT NOT NULL,
    size_bytes BIGINT NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    created_by_name TEXT,
    created_at TEXT NOT NULL
  );
  -- Supabase also serves the public schema through its web API. Row level security with no policies
  -- blocks that API; the app's own connection owns the tables and is not affected.
  ${postgresTables.map((table) => `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`).join("\n  ")}
`;

app.disable("x-powered-by");
const parseSmallJson = express.json({ limit: "64kb" });
const parseImportJson = express.json({ limit: "3mb" });
app.use((req, res, next) => (["/api/users/import", "/api/attendance-sheets/import"].includes(req.path) ? parseImportJson : parseSmallJson)(req, res, next));
app.use("/vendor", express.static(path.join(__dirname, "node_modules", "html5-qrcode")));

// Use server-selected types. Other attachments are opaque downloads, regardless of the
// Content-Type supplied by the uploader.
const attachmentTypes = new Map([
  [".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  [".xls", "application/vnd.ms-excel"],
  [".csv", "text/csv"],
  [".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  [".pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  [".pdf", "application/pdf"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"]
]);
// How many files one upload may carry (attachments on assignments, submissions, excuses, transfers).
const maxAttachments = 5;

const upload = multer({
  // Attachments are kept in the database so every server instance can serve them.
  storage: multer.memoryStorage(),
  defParamCharset: "utf8",
  limits: { fileSize: 10 * 1024 * 1024, files: maxAttachments }
});

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

// Same format as hashPassword, without blocking the server while many passwords are hashed.
function hashPasswordAsync(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, key) => (error ? reject(error) : resolve(`${salt}:${key.toString("hex")}`)));
  });
}

function generatePassword(length = 12) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length }, () => alphabet[crypto.randomInt(alphabet.length)]).join("");
}

function verifyPassword(password, stored) {
  const [salt, expectedHex] = stored.split(":");
  const expected = Buffer.from(expectedHex, "hex");
  const actual = crypto.scryptSync(password, salt, expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function tokenHash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function getMailTransport() {
  const host = process.env.SMTP_HOST;
  const from = process.env.MAIL_FROM;
  if (!host || !from) return null;
  const portNumber = Number(process.env.SMTP_PORT || (process.env.SMTP_SECURE === "true" ? 465 : 587));
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
    throw new Error("SMTP_PORT must be a valid port number.");
  }
  const auth = process.env.SMTP_USER || process.env.SMTP_PASS
    ? { user: process.env.SMTP_USER || "", pass: process.env.SMTP_PASS || "" }
    : undefined;
  if (auth && (!auth.user || !auth.pass)) {
    throw new Error("Set both SMTP_USER and SMTP_PASS, or leave both unset.");
  }
  return {
    transport: nodemailer.createTransport({
      host,
      port: portNumber,
      secure: process.env.SMTP_SECURE === "true",
      ...(auth ? { auth } : {})
    }),
    from
  };
}

function validUploadedFile(file) {
  if (!file.buffer.length) return false;
  // Only these three formats can be rendered as images or embedded PDFs in the portal.
  const extension = path.extname(cleanUploadedFileName(file.originalname)).toLowerCase();
  const header = file.buffer.subarray(0, 8);
  if (extension === ".pdf") return header.subarray(0, 5).toString() === "%PDF-";
  if (extension === ".png") return header.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (extension === ".jpg" || extension === ".jpeg") {
    return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  }
  return true;
}

function cleanUploadedFileName(name) {
  const clean = String(name).replace(/[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, "_").trim() || "attachment";
  if (clean.length <= 180) return clean;
  const extension = path.extname(clean);
  const suffix = extension.length <= 40 ? extension : "";
  return (clean.slice(0, 180 - suffix.length) + suffix).toWellFormed();
}

class AttachmentError extends Error {}

function fileIdsFromForm(value) {
  const ids = value === undefined ? [] : (Array.isArray(value) ? value : [value]).map(Number);
  if (ids.length > maxAttachments || ids.some((id) => !Number.isSafeInteger(id) || id < 1)) {
    throw new AttachmentError("Invalid attachment selection.");
  }
  return new Set(ids);
}

// Called only after updating the authorized parent in the same transaction.
async function updateAttachments(req, kind, parentId) {
  const [table, key] = kind === "excuse" ? ["excuse_files", "excuse_id"] : ["assignment_files", "assignment_id"];
  const existing = await db.prepare(`SELECT file_id FROM ${table} WHERE ${key} = ?`).all(parentId);
  const remove = fileIdsFromForm(req.body.removeFile);
  if ([...remove].some((id) => !existing.some((row) => Number(row.file_id) === id))) {
    throw new AttachmentError("The file list changed. Refresh and try again.");
  }
  const count = existing.length - remove.size + (req.files?.length || 0);
  if (count > maxAttachments) throw new AttachmentError(`Keep up to ${maxAttachments} attachments. Remove a file before adding another.`);
  if (kind === "excuse" && !count) throw new AttachmentError("Keep or upload at least one supporting file.");
  const added = await saveUploadedFiles(req.files, req.user.id);
  for (const id of remove) await db.prepare("DELETE FROM stored_files WHERE id = ?").run(id);
  await linkUploadedFiles(`INSERT INTO ${table} (${key}, file_id) VALUES (?, ?)`, parentId, added);
}

// Each history revision owns its attachments. Copy only files selected from this student's
// latest revision of this assignment so that replacing them never changes the history.
async function revisionFiles(req, assignmentId) {
  const keep = fileIdsFromForm(req.body.keepFile);
  const files = [...(req.files || [])];
  if (keep.size + files.length > maxAttachments) throw new AttachmentError(`Keep up to ${maxAttachments} files. Uncheck an old file to replace it.`);
  if (!keep.size) return files;
  const previous = await db.prepare(`
    SELECT f.* FROM stored_files f JOIN submission_files sf ON sf.file_id = f.id
    WHERE sf.submission_id = (SELECT MAX(id) FROM submission_history WHERE assignment_id = ? AND user_id = ?)
  `).all(assignmentId, req.user.id);
  for (const id of keep) {
    const file = previous.find((row) => Number(row.id) === id);
    const buffer = file && await storedFileContent(file);
    if (!buffer) throw new AttachmentError("This attachment is no longer available. Refresh your response.");
    files.push({ originalname: file.original_name, size: buffer.length, buffer });
  }
  return files;
}

function validateAttachments(files) {
  for (const file of files || []) {
    if (!validUploadedFile(file)) {
      throw new AttachmentError(`${cleanUploadedFileName(file.originalname)} is empty or does not match its file type.`);
    }
  }
}

async function saveUploadedFiles(files, ownerUserId) {
  if (!files?.length) return [];
  validateAttachments(files);
  const fileIds = [];
  for (const file of files) {
    const extension = path.extname(cleanUploadedFileName(file.originalname)).toLowerCase();
    const result = await db.prepare(`
      INSERT INTO stored_files (owner_user_id, original_name, storage_name, mime_type, size_bytes, created_at, content)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      RETURNING id
    `).run(
      ownerUserId,
      cleanUploadedFileName(file.originalname),
      crypto.randomUUID(),
      attachmentTypes.get(extension) || "application/octet-stream",
      file.size,
      databaseTimestamp(),
      file.buffer
    );
    fileIds.push(Number(result.lastInsertRowid));
  }
  return fileIds;
}

async function linkUploadedFiles(insertSql, parentId, fileIds) {
  for (const fileId of fileIds) await db.prepare(insertSql).run(parentId, fileId);
}

async function getFileLinks(query, ...parameters) {
  return (await db.prepare(query).all(...parameters)).map((file) => ({
    id: file.id,
    name: file.original_name,
    size: file.size_bytes,
    url: `/api/files/${file.id}`
  }));
}

function getLocalParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function sessionNow() {
  const now = process.env.NODE_ENV === "test" && process.env.NSTP_TEST_NOW
    ? new Date(process.env.NSTP_TEST_NOW)
    : new Date();
  if (Number.isNaN(now.getTime())) throw new Error("NSTP_TEST_NOW must be a valid date when set in tests.");
  return now;
}

function databaseTimestamp(now = sessionNow()) {
  return now.toISOString().replace("T", " ").slice(0, 19);
}

function sessionDateAndClock(now = sessionNow()) {
  const parts = getLocalParts(now);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday,
    clock: `${parts.hour}:${parts.minute}:${parts.second}`
  };
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

app.use("/api", async (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  const bearer = req.path.startsWith("/mobile/")
    ? (req.get("authorization") || "").match(/^Bearer ([A-Za-z0-9_-]+)$/)
    : null;
  const cookie = req.headers.cookie || "";
  const match = cookie.match(/(?:^|;\s*)nstp_session=([^;]+)/);
  const sessionToken = bearer?.[1] || (match ? decodeURIComponent(match[1]) : null);
  if (!sessionToken) return next();
  const session = await db.prepare(`
    SELECT sessions.csrf_token, users.id, users.username, users.full_name, users.role, users.program, users.section_id,
           sections.name AS section_name
    FROM sessions JOIN users ON users.id = sessions.user_id
    LEFT JOIN sections ON sections.id = users.section_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(tokenHash(sessionToken), Date.now());
  if (session) {
    req.mobileBearer = Boolean(bearer);
    req.user = {
      id: session.id,
      username: session.username,
      fullName: session.full_name,
      role: session.role,
      program: session.program,
      sectionId: session.section_id,
      sectionName: session.section_name
    };
    req.csrfToken = session.csrf_token;
  }
  next();
});

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in." });
  next();
}

function requireMobileBearer(req, res, next) {
  if (!req.mobileBearer) return res.status(401).json({ error: "Mobile sign-in is required." });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in." });
  if (req.user.role !== "admin") return res.status(403).json({ error: "Admin access is required." });
  next();
}

async function hasScannerPermission(userId, sectionId) {
  return Boolean(await db.prepare(`
    SELECT 1 FROM scanner_permissions
    WHERE student_user_id = ? AND section_id = ?
  `).get(userId, sectionId));
}

async function requireAttendanceScanner(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in." });
  if (req.user.role === "admin") return next();
  if (req.user.role === "facilitator") {
    if (!req.user.sectionId) return res.status(403).json({ error: "Ask an admin to assign your facilitator account to a section first." });
    return next();
  }
  if (req.user.role !== "student" || !await hasScannerPermission(req.user.id, req.user.sectionId)) {
    return res.status(403).json({ error: "An active facilitator-granted scanner permission is required." });
  }
  next();
}

app.use("/api", async (req, res, next) => {
  if (req.method === "GET" || req.path === "/setup" || req.path === "/login" ||
      req.path === "/demo-login" || req.path === "/logout" || req.path === "/signup" ||
      req.path === "/setup-password" || req.path === "/mobile/login") {
    return next();
  }
  if (!req.user) return res.status(401).json({ error: "Please sign in." });
  if (req.mobileBearer) return next();
  if (!req.csrfToken || req.get("x-csrf-token") !== req.csrfToken) {
    return res.status(403).json({ error: "Refresh the page and try again." });
  }
  next();
});

// Audit history: every successful change made through the API is recorded with who made it.
// Routes may set req.audit = { details, actor } to describe the change more precisely.
const auditLabels = {
  "POST /api/setup": "Completed first-time setup",
  "POST /api/login": "Signed in",
  "POST /api/mobile/logout": "Signed out of field scanner",
  "POST /api/demo-login": "Signed in with a demo account",
  "POST /api/logout": "Signed out",
  "POST /api/setup-password": "Set a password with a setup link",
  "POST /api/scanner-permissions": "Granted scanner access",
  "DELETE /api/scanner-permissions": "Revoked scanner access",
  "DELETE /api/scanner-permissions/:sectionId": "Revoked scanner access (admin)",
  "PATCH /api/unassigned-students/:id/section": "Added a student to a section",
  "PUT /api/sections/:id/facilitators": "Updated section facilitators",
  "POST /api/sections": "Created a section",
  "PATCH /api/sections/:id": "Renamed a section",
  "DELETE /api/sections/:id": "Deleted a section",
  "POST /api/sections/merge": "Merged duplicate sections",
  "POST /api/users": "Created an account",
  "PATCH /api/users/:id": "Updated an account",
  "DELETE /api/users/:id": "Deleted an account",
  "POST /api/users/:id/password": "Reset a password",
  "PATCH /api/users/:id/student-number": "Set a school ID number",
  "PATCH /api/users/:id/section": "Changed a facilitator's section",
  "PUT /api/session-schedule": "Updated session times",
  "PUT /api/session-calendar": "Changed a session day",
  "POST /api/attendance/:studentId/void": "Voided attendance",
  "POST /api/attendance/:studentId/void-request": "Requested an attendance void",
  "PATCH /api/attendance/void-requests/:requestId": "Reviewed a void request",
  "POST /api/program-transfers": "Requested a program transfer",
  "POST /api/program-transfers/:id/cancel": "Cancelled a program transfer request",
  "PATCH /api/program-transfers/:id": "Reviewed a program transfer request",
  "POST /api/attendance/scan": "Recorded an attendance scan",
  "POST /api/assignments": "Posted an assignment",
  "PATCH /api/assignments/:id": "Edited an assignment",
  "DELETE /api/assignments/:id": "Deleted an assignment",
  "POST /api/assignments/:id/archive": "Changed an assignment's archive status",
  "POST /api/assignments/:id/nas": "Sent an archive to the NAS",
  "POST /api/assignments/:id/submissions": "Submitted an assignment response",
  "POST /api/programs": "Added a program",
  "PUT /api/excuses/:id": "Updated an excuse letter",
  "POST /api/excuses": "Submitted an excuse letter",
  "PATCH /api/excuses/:id": "Reviewed an excuse letter",
  "PUT /api/facilitator-profile": "Updated facilitator profile"
};

async function writeAudit(actor, action, details = "") {
  try {
    await db.prepare(`
      INSERT INTO audit_log (created_at, actor_user_id, actor_name, actor_role, action, details)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      databaseTimestamp(),
      actor?.id ?? null,
      actor?.fullName ?? null,
      actor?.role ?? null,
      action,
      String(details || "").slice(0, 1000)
    );
  } catch (error) {
    console.error("Unable to write audit history:", error.message);
  }
}

app.use("/api", (req, res, next) => {
  if (req.method === "GET") return next();
  const sendJson = res.json.bind(res);
  // The entry is written before the response goes out: on Vercel, work after the response may never run.
  res.json = (body) => {
    const action = res.statusCode < 400 && (req.audit?.action || auditLabels[`${req.method} ${req.route?.path}`]);
    if (!action) return sendJson(body);
    const details = req.audit?.details ?? (body?.student ? `${body.student} · ${body.action || ""} ${body.status || ""}`.trim() : "");
    writeAudit(req.audit?.actor || req.user, action, details).finally(() => sendJson(body));
    return res;
  };
  next();
});

app.get("/api/audit", requireAdmin, async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase().slice(0, 100) : "";
  const beforeId = Number(req.query.before);
  const conditions = [];
  const parameters = [];
  if (search) {
    conditions.push("(LOWER(action) LIKE ? OR LOWER(COALESCE(details, '')) LIKE ? OR LOWER(COALESCE(actor_name, '')) LIKE ?)");
    parameters.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (Number.isInteger(beforeId) && beforeId > 0) {
    conditions.push("id < ?");
    parameters.push(beforeId);
  }
  const entries = await db.prepare(`
    SELECT id, created_at, actor_name, actor_role, action, details FROM audit_log
    ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
    ORDER BY id DESC LIMIT 101
  `).all(...parameters);
  res.json({ entries: entries.slice(0, 100), hasMore: entries.length > 100 });
});

app.get("/api/setup", async (req, res) => {
  res.json({
    setupRequired: (await db.prepare("SELECT COUNT(*) AS count FROM users").get()).count === 0,
    demoAccountsAvailable: await getDemoAccountsAvailable(),
    storageWarning: temporaryStorage
      ? "This online demo is not connected to its database yet, so sign-ins may not stay active and changes may not be saved. The administrator needs to connect Turso in Vercel and redeploy."
      : null
  });
});

app.post("/api/setup", async (req, res) => {
  const body = req.body || {};
  const email = body.email;
  const fullName = fullNameFromParts(body);
  const password = body.password;
  if ((await db.prepare("SELECT COUNT(*) AS count FROM users").get()).count !== 0) {
    return res.status(409).json({ error: "Initial admin setup has already been completed." });
  }
  if (!validInstitutionalEmail(email) || !validName(fullName) || !validNameParts(body) || !validPassword(password)) {
    return res.status(400).json({ error: "Enter a valid email, last name, first name, and a password of at least 10 characters. Middle name and suffix are optional." });
  }
  try {
    const result = await db.prepare(
      "INSERT INTO users (username, full_name, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?) RETURNING id"
    ).run(normalizeInstitutionalEmail(email), fullName.trim(), hashPassword(password), databaseTimestamp());
    await ensureDemoAccounts();
    await createSession(req, res, Number(result.lastInsertRowid));
    req.audit = { actor: { id: Number(result.lastInsertRowid), fullName: fullName.trim(), role: "admin" } };
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") return res.status(409).json({ error: "That email is already in use." });
    throw error;
  }
  res.json({ ok: true });
});

app.post("/api/login", async (req, res) => {
  const { username, password } = req.body || {};
  const user = typeof username === "string"
    ? await db.prepare("SELECT id, full_name, role, password_hash FROM users WHERE LOWER(username) = LOWER(?)").get(username.trim())
    : null;
  if (!user || typeof password !== "string" || !verifyPassword(password, user.password_hash)) {
    await writeAudit(null, "Failed sign-in attempt", typeof username === "string" ? username.trim().slice(0, 120) : "");
    return res.status(401).json({ error: "Incorrect username or password." });
  }
  await createSession(req, res, user.id);
  req.audit = { actor: { id: user.id, fullName: user.full_name, role: user.role } };
  res.json({ ok: true });
});

app.post("/api/mobile/login", async (req, res) => {
  const { username, password } = req.body || {};
  const user = typeof username === "string"
    ? await db.prepare("SELECT id, password_hash, role, section_id FROM users WHERE LOWER(username) = LOWER(?)")
      .get(username.trim())
    : null;
  if (!user || typeof password !== "string" || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: "Incorrect username or password." });
  }
  if (user.role === "facilitator" && !user.section_id) {
    return res.status(403).json({ error: "Ask an admin to assign your facilitator account to a section first." });
  }
  if (user.role === "student" && !await hasScannerPermission(user.id, user.section_id)) {
    return res.status(403).json({ error: "An active facilitator-granted scanner permission is required." });
  }
  const session = await createMobileSession(user.id);
  req.audit = {
    action: "Signed in on field scanner",
    actor: { id: user.id, fullName: (await db.prepare("SELECT full_name FROM users WHERE id = ?").get(user.id)).full_name, role: user.role }
  };
  res.json(session);
});

app.get("/api/mobile/bootstrap", requireMobileBearer, requireAttendanceScanner, async (req, res) => {
  const students = await db.prepare(`
    SELECT id, full_name, username, program, section_id, qr_token, student_number
    FROM users WHERE role = 'student'
      AND (? = 'admin' OR section_id = ?)
    ORDER BY full_name
  `).all(req.user.role, req.user.sectionId);
  res.json({
    user: req.user,
    students: students.map((student) => ({
      id: student.id,
      name: student.full_name,
      username: student.username,
      program: student.program,
      sectionId: student.section_id,
      qrToken: student.qr_token,
      studentNumber: student.student_number
    })),
    semester: getSemesterNumberForDate(sessionDateAndClock().date),
    serverUtc: sessionNow().toISOString(),
    timeZone
  });
});

app.post("/api/mobile/logout", requireMobileBearer, async (req, res) => {
  const token = req.get("authorization").slice("Bearer ".length);
  await db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash(token));
  res.json({ ok: true });
});

app.post("/api/signup", asyncRoute(async (req, res) => {
  const mail = getMailTransport();
  if (!mail) {
    return res.status(503).json({ error: "Account setup email is unavailable. The administrator must configure SMTP mail delivery." });
  }
  const body = req.body || {};
  const email = normalizeInstitutionalEmail(typeof body.email === "string" ? body.email : "");
  const fullName = fullNameFromParts(body).trim();
  if (!validInstitutionalEmail(email) || !validName(fullName) || !validNameParts(body)) {
    return res.status(400).json({ error: "Enter the email and name used by your student account." });
  }
  const user = await db.prepare(`
    SELECT id, full_name FROM users
    WHERE LOWER(username) = LOWER(?) AND role = 'student' AND LOWER(full_name) = LOWER(?)
  `).get(email, fullName);
  if (user) {
    const token = crypto.randomBytes(32).toString("base64url");
    await db.prepare("DELETE FROM account_setup_tokens WHERE user_id = ?").run(user.id);
    await db.prepare("INSERT INTO account_setup_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .run(tokenHash(token), user.id, Date.now() + 30 * 60 * 1000);
    const baseUrl = (process.env.APP_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, "");
    const setupUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;
    try {
      await mail.transport.sendMail({
        from: mail.from,
        to: email,
        subject: "Set up your NSTP attendance account",
        text: `Hello ${user.full_name},\n\nUse this single-use link to set or reset your NSTP attendance password. It expires in 30 minutes:\n${setupUrl}\n\nIf you did not request this, you can ignore this email.`
      });
    } catch (error) {
      await db.prepare("DELETE FROM account_setup_tokens WHERE token_hash = ?").run(tokenHash(token));
      throw error;
    }
  }
  res.json({ ok: true, message: "If a matching student account exists, an account setup link has been sent to its email." });
}));

app.post("/api/setup-password", async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token : "";
  const password = req.body?.password;
  if (!token || !validPassword(password)) {
    return res.status(400).json({ error: "Use a valid setup link and a password of at least 10 characters." });
  }
  const tokenDigest = tokenHash(token);
  const setupToken = await db.prepare(`
    SELECT user_id FROM account_setup_tokens WHERE token_hash = ? AND expires_at > ?
  `).get(tokenDigest, Date.now());
  if (!setupToken) return res.status(400).json({ error: "This account setup link is invalid or expired. Request a new link." });
  await db.prepare("UPDATE users SET password_hash = ? WHERE id = ?")
    .run(hashPassword(password), setupToken.user_id);
  await db.prepare("DELETE FROM account_setup_tokens WHERE user_id = ?").run(setupToken.user_id);
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(setupToken.user_id);
  res.json({ ok: true });
});

app.post("/api/demo-login", async (req, res) => {
  const role = typeof req.body?.role === "string" ? req.body.role : "";
  const account = Object.prototype.hasOwnProperty.call(demoAccounts, role) ? demoAccounts[role] : null;
  if (!isDemoLoginEnabled() || !account) {
    return res.status(404).json({ error: "Demo sign-in is unavailable." });
  }
  const user = await db.prepare("SELECT id, full_name FROM users WHERE LOWER(username) = LOWER(?) AND role = ?")
    .get(account.username, account.role);
  if (!user) return res.status(404).json({ error: "That demo account is not set up." });
  await createSession(req, res, user.id);
  req.audit = { actor: { id: user.id, fullName: user.full_name, role: account.role } };
  res.json({ ok: true, demo: true, role: account.role });
});

app.post("/api/logout", async (req, res) => {
  const match = (req.headers.cookie || "").match(/(?:^|;\s*)nstp_session=([^;]+)/);
  if (match) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash(decodeURIComponent(match[1])));
  res.setHeader("Set-Cookie", "nstp_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
  res.json({ ok: true });
});

function isDemoLoginEnabled() {
  return process.env.NODE_ENV !== "test" || process.env.ENABLE_DEMO_LOGIN !== "false";
}

async function getDemoAccountsAvailable() {
  if (!isDemoLoginEnabled()) {
    return { student: false, facilitator: false, admin: false };
  }
  const available = {};
  for (const [label, account] of Object.entries(demoAccounts)) {
    const user = await db.prepare("SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND role = ?")
      .get(account.username, account.role);
    available[label] = Boolean(user);
  }
  return available;
}

async function ensureDemoAccounts() {
  if (!isDemoLoginEnabled()) return;
  // Locally, demo accounts wait until the first admin is set up. On Vercel the demo opens straight
  // to the sign-in page, so a new, empty database gets the demo accounts right away.
  if (!process.env.VERCEL && (await db.prepare("SELECT COUNT(*) AS count FROM users").get()).count === 0) return;

  let sectionNeeded = false;
  for (const role of ["student", "facilitator"]) {
    const account = demoAccounts[role];
    if (!await db.prepare("SELECT 1 FROM users WHERE LOWER(username) = LOWER(?) AND role = ?")
      .get(account.username, account.role)) {
      sectionNeeded = true;
    }
  }
  let sectionId = null;
  if (sectionNeeded) {
    await db.prepare("INSERT INTO sections (name) VALUES (?) ON CONFLICT DO NOTHING").run("Demo Section");
    sectionId = (await db.prepare("SELECT id FROM sections WHERE name = ?").get("Demo Section")).id;
  }

  for (const [label, account] of Object.entries(demoAccounts)) {
    if (await db.prepare("SELECT 1 FROM users WHERE LOWER(username) = LOWER(?)")
      .get(account.username)) continue;
    const role = account.role;
    // OR IGNORE: several Vercel instances can start at once against the same shared database.
    await db.prepare(`
      INSERT INTO users (username, full_name, password_hash, role, program, section_id, facilitator_slot, qr_token, created_at)
      VALUES (?, ?, ?, ?, 'CWTS', ?, ?, ?, ?)
      ON CONFLICT DO NOTHING
    `).run(
      account.username,
      `Demo ${label[0].toUpperCase()}${label.slice(1)}`,
      hashPassword(crypto.randomBytes(32).toString("hex")),
      role,
      role === "student" || role === "facilitator" ? sectionId : null,
      role === "facilitator" ? "primary" : null,
      role === "student" ? crypto.randomBytes(24).toString("base64url") : null,
      databaseTimestamp()
    );
  }
}

async function createSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const csrfToken = crypto.randomBytes(24).toString("base64url");
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  await db.prepare("INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at) VALUES (?, ?, ?, ?)")
    .run(tokenHash(token), userId, csrfToken, expiresAt);
  const secure = process.env.NODE_ENV === "production" ? " Secure;" : "";
  res.setHeader("Set-Cookie", `nstp_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800;${secure}`);
}

async function createMobileSession(userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  await db.prepare("INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at) VALUES (?, ?, ?, ?)")
    .run(tokenHash(token), userId, crypto.randomBytes(24).toString("base64url"), expiresAt);
  return { token, expiresAt };
}

function validInstitutionalEmail(value) {
  return typeof value === "string" && value.trim().length <= 254 &&
    /^[^\s@]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(value.trim());
}

function normalizeInstitutionalEmail(value) {
  return value.trim().toLowerCase();
}

function validName(value) {
  return typeof value === "string" && value.trim().length >= 2 && value.trim().length <= 100;
}

function validNamePart(value) {
  return typeof value === "string" && value.trim().length >= 1 && value.trim().length <= 80;
}

function validOptionalNamePart(value) {
  return value === undefined || value === null ||
    (typeof value === "string" && value.trim().length <= 80);
}

function validNameParts(body) {
  return validNamePart(body.lastName) &&
    validNamePart(body.firstName) &&
    validOptionalNamePart(body.middleName) &&
    validOptionalNamePart(body.suffix);
}

// Course (e.g. BSN, BSCE) and year level are shown on attendance sheets.
const courseRule = "Course can use letters, digits, spaces, and - . / & (up to 30 characters), e.g. BSN or BSED-MATH.";
const yearLevelRule = "Year level must be a number from 1 to 6.";
// NSTP programs, and the student categories under them. Catechism belongs to LTS; Socio-cultural
// and Working student belong to CWTS; Sports students can be in CWTS or ROTC (not LTS).
const standardPrograms = [
  { code: "CWTS", name: "Civic Welfare Training Service" },
  { code: "LTS", name: "Literacy Training Service" },
  { code: "ROTC", name: "Reserve Officers' Training Corps" }
];
const programRule = "Choose a program from the program list.";
async function listPrograms() {
  return [...standardPrograms, ...await db.prepare("SELECT code, name FROM custom_programs ORDER BY code").all()];
}
async function validProgram(code) {
  return typeof code === "string" && (standardPrograms.some((item) => item.code === code) ||
    Boolean(await db.prepare("SELECT 1 FROM custom_programs WHERE code = ?").get(code)));
}

app.get("/api/programs", requireAuth, async (req, res) => res.json(await listPrograms()));
app.post("/api/programs", requireAdmin, async (req, res) => {
  const code = typeof req.body?.code === "string" ? req.body.code.trim().toUpperCase() : "";
  const name = typeof req.body?.name === "string" ? req.body.name.trim().replace(/\s+/g, " ") : "";
  if (!/^[A-Z][A-Z0-9-]{1,11}$/.test(code) || name.length < 2 || name.length > 100) {
    return res.status(400).json({ error: "Enter a 2–12 character code starting with a letter and a program name of 2–100 characters." });
  }
  const programs = await listPrograms();
  if (programs.some((item) => item.code === code || item.name.toLowerCase() === name.toLowerCase())) {
    return res.status(409).json({ error: "A program with this code or name already exists." });
  }
  const saved = await db.prepare("INSERT INTO custom_programs (code, name) VALUES (?, ?) ON CONFLICT (code) DO NOTHING").run(code, name);
  if (!saved.changes) return res.status(409).json({ error: "This program code already exists." });
  req.audit = { details: `${code} · ${name}` };
  res.status(201).json({ code, name });
});

const studentCategories = [
  { name: "Sports", programs: ["CWTS", "ROTC"] },
  { name: "Catechism", programs: ["LTS"] },
  { name: "Socio-cultural", programs: ["CWTS"] },
  { name: "Working student", programs: ["CWTS"] }
];
const categoryRule = "Category must be Sports, Catechism, Socio-cultural, or Working student (or left blank).";

// "" for no category, the category's name, or null when the text is not a category.
function normalizeCategory(value) {
  if (value === undefined || value === null) return "";
  const text = String(value).trim().toLowerCase().replace(/[^a-z]/g, "");
  if (!text || ["none", "regular", "na"].includes(text)) return "";
  if (text.startsWith("sport") || text.startsWith("athlet")) return "Sports";
  if (text.startsWith("catech")) return "Catechism";
  if (text.startsWith("socio") || text.includes("cultur")) return "Socio-cultural";
  if (text.startsWith("working") || text === "ws") return "Working student";
  return null;
}

function categoryPrograms(category) {
  return studentCategories.find((item) => item.name === category)?.programs || null;
}

// The program a category always sets (Catechism → LTS), or null when it allows more than one.
function categoryProgram(category) {
  const programs = categoryPrograms(category);
  return programs && programs.length === 1 ? programs[0] : null;
}

// The program a student ends up in: the category's own program when it has one. A program the
// category does not allow is refused, so a Catechism student can never be filed under CWTS and a
// Sports student never under LTS. `fallback` is the program used when none is written (the
// student's current program, or the default for new students).
function programWithCategory(program, category, fallback = "") {
  const allowed = categoryPrograms(category);
  if (!allowed) return { program: program || "" };
  const fixed = categoryProgram(category);
  const effective = program || (fixed ? "" : fallback);
  if (effective && !allowed.includes(effective)) {
    return fixed
      ? { error: `${category} belongs to ${fixed}. Choose ${fixed} as the program, or another category.` }
      : { error: `${category} is only for ${allowed.join(" or ")} students. Choose ${allowed.join(" or ")} as the program, or another category.` };
  }
  return { program: fixed || program || "" };
}

function normalizeCourse(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" && typeof value !== "number") return false;
  const course = String(value).trim().replace(/\s+/g, " ").toUpperCase();
  if (!course) return null;
  return /^[A-Z0-9][A-Z0-9 .\/&-]{0,29}$/.test(course) ? course : false;
}
function normalizeYearLevel(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim().toLowerCase();
  if (!text) return null;
  const words = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 };
  const match = text.match(/^([1-6])(st|nd|rd|th)?( year)?$/) || text.match(/^(first|second|third|fourth|fifth|sixth)( year)?$/);
  if (!match) return false;
  return words[match[1]] || Number(match[1]);
}
// The separate name parts, kept so lists can show "LAST, FIRST MIDDLE".
function namePartValues(body) {
  const clean = (value) => typeof value === "string" && value.trim() ? value.trim().replace(/\s+/g, " ") : null;
  return [clean(body.lastName), clean(body.firstName), clean(body.middleName), clean(body.suffix)];
}

function fullNameFromParts(body) {
  const parts = [body.firstName, body.middleName, body.lastName, body.suffix]
    .map((part) => typeof part === "string" ? part.trim() : "");
  return parts.filter(Boolean).join(" ");
}

function validPassword(value) {
  return typeof value === "string" && value.length >= 10 && value.length <= 200;
}

app.get("/api/me", requireAuth, async (req, res) => {
  const canScan = req.user.role === "admin" || Boolean(await db.prepare(`
    SELECT 1 FROM scanner_permissions WHERE student_user_id = ? AND section_id = ?
  `).get(req.user.id, req.user.sectionId));
  res.json({ user: { ...req.user, canScan }, csrfToken: req.csrfToken, timeZone, programs: await listPrograms() });
});

// Count only work the signed-in user can act on. Avoid loading request bodies or files for the menu.
app.get("/api/navigation-counts", requireAuth, async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const { id, role, sectionId } = req.user;
  if (role === "student") {
    const today = sessionDateAndClock().date;
    return res.json(await db.prepare(`
      SELECT COUNT(*) AS submissions FROM assignments a
      WHERE a.archived_at IS NULL AND (a.section_id IS NULL OR a.section_id = ?)
        AND (a.open_date IS NULL OR a.open_date <= ?)
        AND (a.due_date IS NULL OR a.due_date >= ?)
        AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.assignment_id = a.id AND s.user_id = ?)
    `).get(sectionId, today, today, id));
  }
  if (role === "admin") {
    return res.json(await db.prepare(`
      SELECT (SELECT COUNT(*) FROM excuse_requests WHERE status = 'pending') AS letters,
             (SELECT COUNT(*) FROM program_transfer_requests WHERE status = 'pending') AS transfer
    `).get());
  }
  if (role === "facilitator" && sectionId) {
    return res.json(await db.prepare(`
      SELECT COUNT(*) AS letters FROM excuse_requests e JOIN users u ON u.id = e.user_id
      WHERE e.status = 'pending' AND u.section_id = ?
    `).get(sectionId));
  }
  res.json({});
});

// Facilitator profiles: a photo, a short message, contact details, and consultation hours,
// so students can recognize the facilitators of their section.
const facilitatorProfileLimits = { bio: 500, contact: 150, availability: 150 };
const facilitatorPhotoMaxBytes = 3 * 1024 * 1024;

function facilitatorProfileRow(row, viewer) {
  return {
    id: row.id,
    name: row.full_name,
    email: row.username,
    facilitatorSlot: row.facilitator_slot,
    sectionId: row.section_id,
    sectionName: row.section_name || "",
    bio: row.bio || "",
    contact: row.contact || "",
    availability: row.availability || "",
    photoUrl: row.photo_file_id ? `/api/files/${row.photo_file_id}` : "",
    updatedAt: row.updated_at || "",
    isMe: row.id === viewer.id
  };
}

app.get("/api/facilitator-profiles", requireAuth, async (req, res) => {
  const admin = req.user.role === "admin";
  if (!admin && !req.user.sectionId) return res.json({ sectionName: "", facilitators: [] });
  const rows = await db.prepare(`
    SELECT users.id, users.full_name, users.username, users.section_id, users.facilitator_slot, sections.name AS section_name,
           facilitator_profiles.bio, facilitator_profiles.contact, facilitator_profiles.availability,
           facilitator_profiles.photo_file_id, facilitator_profiles.updated_at
    FROM users
    LEFT JOIN sections ON sections.id = users.section_id
    LEFT JOIN facilitator_profiles ON facilitator_profiles.user_id = users.id
    WHERE users.role = 'facilitator' ${admin ? "" : "AND users.section_id = ?"}
    ORDER BY sections.name, users.facilitator_slot, users.full_name
  `).all(...(admin ? [] : [req.user.sectionId]));
  res.json({
    sectionName: admin ? "" : (rows[0]?.section_name || req.user.sectionName || ""),
    facilitators: rows.map((row) => facilitatorProfileRow(row, req.user))
  });
});

app.put("/api/facilitator-profile", requireAuth, upload.single("photo"), async (req, res) => {
  if (req.user.role !== "facilitator") return res.status(403).json({ error: "Only facilitators have a facilitator profile." });
  const values = {};
  for (const [field, limit] of Object.entries(facilitatorProfileLimits)) {
    const value = String(req.body?.[field] ?? "").replace(/\r\n/g, "\n").trim();
    if (value.length > limit) return res.status(400).json({ error: `Keep the ${field === "bio" ? "message" : field} under ${limit} characters.` });
    values[field] = value;
  }
  const photo = req.file;
  if (photo) {
    const extension = path.extname(photo.originalname).toLowerCase();
    if (![".jpg", ".jpeg", ".png"].includes(extension) || !validUploadedFile(photo)) {
      return res.status(400).json({ error: "The profile photo must be a JPG or PNG image." });
    }
    if (photo.size > facilitatorPhotoMaxBytes) return res.status(413).json({ error: "The profile photo must be 3 MB or smaller." });
  }
  const existing = await db.prepare("SELECT photo_file_id FROM facilitator_profiles WHERE user_id = ?").get(req.user.id);
  let photoFileId = existing?.photo_file_id || null;
  const removePhoto = req.body?.removePhoto === "1" || req.body?.removePhoto === "true";
  await db.transaction(async () => {
    const oldPhoto = photoFileId;
    if (photo) [photoFileId] = await saveUploadedFiles([photo], req.user.id);
    else if (removePhoto) photoFileId = null;
    const now = databaseTimestamp();
    if (existing) {
      await db.prepare(`
        UPDATE facilitator_profiles SET bio = ?, contact = ?, availability = ?, photo_file_id = ?, updated_at = ? WHERE user_id = ?
      `).run(values.bio, values.contact, values.availability, photoFileId, now, req.user.id);
    } else {
      await db.prepare(`
        INSERT INTO facilitator_profiles (user_id, bio, contact, availability, photo_file_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      `).run(req.user.id, values.bio, values.contact, values.availability, photoFileId, now);
    }
    if (oldPhoto && oldPhoto !== photoFileId) await db.prepare("DELETE FROM stored_files WHERE id = ?").run(oldPhoto);
  });
  req.audit = { details: `${req.user.fullName || req.user.full_name || req.user.username}${photo ? " · new photo" : removePhoto ? " · photo removed" : ""}` };
  res.json({ ok: true });
});

app.get("/api/scanner-permissions", requireAuth, async (req, res) => {
  if (req.user.role !== "facilitator") return res.status(403).json({ error: "Facilitator access is required." });
  if (!req.user.sectionId) {
    return res.json({ section: null, students: [], permission: null });
  }
  const students = await db.prepare(`
    SELECT id, full_name, username FROM users
    WHERE role = 'student' AND section_id = ?
    ORDER BY LOWER(full_name)
  `).all(req.user.sectionId);
  const permission = await db.prepare(`
    SELECT scanner_permissions.student_user_id, users.full_name, users.username,
           scanner_permissions.granted_at
    FROM scanner_permissions JOIN users ON users.id = scanner_permissions.student_user_id
    WHERE scanner_permissions.section_id = ?
  `).get(req.user.sectionId);
  res.json({
    section: { id: req.user.sectionId, name: req.user.sectionName },
    students,
    permission: permission || null
  });
});

app.post("/api/scanner-permissions", requireAuth, async (req, res) => {
  if (req.user.role !== "facilitator") return res.status(403).json({ error: "Facilitator access is required." });
  if (!req.user.sectionId) return res.status(409).json({ error: "Ask an admin to assign your facilitator account to a section first." });
  const studentId = Number(req.body?.studentId);
  if (!Number.isInteger(studentId) || !await db.prepare(`
    SELECT 1 FROM users WHERE id = ? AND role = 'student' AND section_id = ?
  `).get(studentId, req.user.sectionId)) {
    return res.status(400).json({ error: "Choose a student from your assigned section." });
  }
  const current = await db.prepare("SELECT student_user_id FROM scanner_permissions WHERE section_id = ?")
    .get(req.user.sectionId);
  if (current?.student_user_id === studentId) return res.json({ ok: true });
  if (current) return res.status(409).json({ error: "A student already has scanner access for this section. Revoke it before granting access to another student." });
  await db.prepare(`
    INSERT INTO scanner_permissions (section_id, student_user_id, granted_by_user_id)
    VALUES (?, ?, ?)
  `).run(req.user.sectionId, studentId, req.user.id);
  res.status(201).json({ ok: true });
});

app.delete("/api/scanner-permissions", requireAuth, async (req, res) => {
  if (req.user.role !== "facilitator") return res.status(403).json({ error: "Facilitator access is required." });
  if (!req.user.sectionId) return res.status(409).json({ error: "Ask an admin to assign your facilitator account to a section first." });
  await db.prepare("DELETE FROM scanner_permissions WHERE section_id = ?").run(req.user.sectionId);
  res.json({ ok: true });
});

// Admin view of scanner access: every section, its facilitators, and the student (if any) allowed to scan.
app.get("/api/scanner-permissions/all", requireAdmin, async (req, res) => {
  const sections = await db.prepare(`
    SELECT sections.id, sections.name,
           scanner_permissions.student_user_id, scanner_permissions.granted_at,
           student.full_name AS student_name, student.username AS student_username, student.student_number,
           granter.full_name AS granted_by_name
    FROM sections
    LEFT JOIN scanner_permissions ON scanner_permissions.section_id = sections.id
    LEFT JOIN users AS student ON student.id = scanner_permissions.student_user_id
    LEFT JOIN users AS granter ON granter.id = scanner_permissions.granted_by_user_id
    ORDER BY LOWER(sections.name)
  `).all();
  const facilitators = await db.prepare(`
    SELECT section_id, full_name, facilitator_slot FROM users WHERE role = 'facilitator' AND section_id IS NOT NULL ORDER BY facilitator_slot, LOWER(full_name)
  `).all();
  const studentCounts = await db.prepare(`
    SELECT section_id, COUNT(*) AS total FROM users WHERE role = 'student' AND section_id IS NOT NULL GROUP BY section_id
  `).all();
  res.json({
    sections: sections.map((row) => ({
      id: row.id,
      name: row.name,
      students: Number(studentCounts.find((count) => count.section_id === row.id)?.total || 0),
      staff: facilitators.filter((person) => person.section_id === row.id).map((person) => ({ name: person.full_name, slot: person.facilitator_slot })),
      facilitators: facilitators.filter((person) => person.section_id === row.id).map((person) => person.full_name),
      permission: row.student_user_id ? {
        studentId: row.student_user_id,
        name: row.student_name,
        email: row.student_username,
        studentNumber: row.student_number || "",
        grantedAt: row.granted_at,
        grantedBy: row.granted_by_name || ""
      } : null
    }))
  });
});

app.delete("/api/scanner-permissions/:sectionId", requireAdmin, async (req, res) => {
  const sectionId = Number(req.params.sectionId);
  const permission = await db.prepare(`
    SELECT sections.name AS section_name, users.full_name FROM scanner_permissions
    JOIN sections ON sections.id = scanner_permissions.section_id
    JOIN users ON users.id = scanner_permissions.student_user_id
    WHERE scanner_permissions.section_id = ?
  `).get(sectionId);
  if (!permission) return res.status(404).json({ error: "No student has scanner access in this section." });
  await db.prepare("DELETE FROM scanner_permissions WHERE section_id = ?").run(sectionId);
  req.audit = { details: `${permission.full_name} · ${permission.section_name}` };
  res.json({ ok: true, student: permission.full_name, section: permission.section_name });
});

app.get("/api/today", requireAuth, async (req, res) => {
  const today = sessionDateAndClock();
  res.json({ ...today, serverTime: sessionNow().toISOString(), semester: getSemesterNumberForDate(today.date), schoolYear: schoolYearOf(today.date), schoolYears: await schoolYearChoices() });
});

app.get("/api/sections", requireAuth, async (req, res) => {
  res.json(await db.prepare(`
    SELECT sections.id, sections.name, COUNT(users.id) AS student_count
    FROM sections LEFT JOIN users ON users.section_id = sections.id AND users.role = 'student'
    GROUP BY sections.id ORDER BY LOWER(sections.name)
  `).all());
});

app.get("/api/unassigned-students", requireAuth, async (req, res) => {
  if (req.user.role !== "facilitator") {
    return res.status(403).json({ error: "Facilitator access is required." });
  }
  if (!req.user.sectionId) {
    return res.status(409).json({ error: "Ask an admin to assign your facilitator account to a section first." });
  }
  const students = await db.prepare(`
    SELECT id, username, full_name, created_at FROM users
    WHERE role = 'student' AND section_id IS NULL
    ORDER BY created_at, LOWER(full_name)
  `).all();
  res.json({ students });
});

app.patch("/api/unassigned-students/:id/section", requireAuth, async (req, res) => {
  if (req.user.role !== "facilitator") {
    return res.status(403).json({ error: "Facilitator access is required." });
  }
  if (!req.user.sectionId) {
    return res.status(409).json({ error: "Ask an admin to assign your facilitator account to a section first." });
  }
  const studentId = Number(req.params.id);
  if (!Number.isInteger(studentId)) return res.status(400).json({ error: "Choose a valid student account." });
  const result = await db.prepare(`
    UPDATE users SET section_id = ?
    WHERE id = ? AND role = 'student' AND section_id IS NULL
  `).run(req.user.sectionId, studentId);
  if (!result.changes) {
    return res.status(409).json({ error: "That student account is no longer waiting for section assignment." });
  }
  res.json({ ok: true });
});

// Section names are tidied before saving ("SECTION   A" → "SECTION A", "SECTIONA" → "SECTION A") and compared
// without spaces, punctuation, or capital letters, so the same section cannot be created twice under another spelling.
function tidySectionName(value) {
  return String(value ?? "").normalize("NFKC").replace(/\s+/g, " ").trim()
    .replace(/^(section)(?=[a-z0-9]{1,4}$)/i, "$1 ");
}

function sectionKey(value) {
  return tidySectionName(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

async function sectionNameProblem(name, exceptId = null) {
  if (name.length < 1 || name.length > 80) return { status: 400, error: "Section name must be 1–80 characters." };
  if (!sectionKey(name)) return { status: 400, error: "Section name must include a letter or number." };
  const clash = (await db.prepare("SELECT id, name FROM sections").all())
    .find((section) => section.id !== exceptId && sectionKey(section.name) === sectionKey(name));
  if (clash) {
    return {
      status: 409,
      error: clash.name === name
        ? `${clash.name} already exists.`
        : `${name} is the same section as ${clash.name}, which already exists. Section names are compared without spaces or capital letters.`
    };
  }
  return null;
}

class StaffingError extends Error {}

// Serialize changes across Vercel instances. SQLite already takes a write lock.
async function changeStaff(callback) {
  return db.transaction(async () => {
    if (db.kind === "postgres") await db.prepare("SELECT pg_advisory_xact_lock(482114)").get();
    return callback();
  });
}

function sectionStaff(sectionId) {
  return db.prepare(`SELECT id, full_name, facilitator_slot FROM users
    WHERE role = 'facilitator' AND section_id = ? ORDER BY id`).all(sectionId);
}

async function verifyStaffRecord(user) {
  const fresh = await db.prepare("SELECT section_id, role, facilitator_slot FROM users WHERE id = ?").get(user.id);
  if (!fresh || fresh.role !== user.role || fresh.section_id !== user.section_id || fresh.facilitator_slot !== user.facilitator_slot) {
    throw new StaffingError("This account has changed. Refresh and try again.");
  }
}

async function checkDeparture(user) {
  if (!user?.section_id || user.role !== "facilitator") return;
  if (user.facilitator_slot === "primary" && (await sectionStaff(user.section_id)).length > 1) {
    throw new StaffingError("Choose a new primary or remove the substitute in Sections before moving this facilitator.");
  }
}

async function checkStaffing(user, sectionId, requestedSlot) {
  const same = user?.role === "facilitator" && user.section_id === sectionId;
  if (!same) await checkDeparture(user);
  if (!sectionId) return null;
  if (same && requestedSlot === undefined) return user.facilitator_slot;
  const slot = requestedSlot ?? "primary";
  if (!["primary", "substitute"].includes(slot)) throw new StaffingError("Choose primary or substitute.");
  const others = (await sectionStaff(sectionId)).filter((person) => person.id !== user?.id);
  if (others.some((person) => person.facilitator_slot === slot)) {
    throw new StaffingError(`This section already has a ${slot} facilitator. Manage assignments in Sections.`);
  }
  if (others.some((person) => !person.facilitator_slot)) throw new StaffingError("Review existing facilitators in Sections first.");
  if (slot === "substitute" && !others.some((person) => person.facilitator_slot === "primary")) {
    throw new StaffingError("Assign a primary facilitator first.");
  }
  return slot;
}

// Replace both choices atomically, including swaps and promotion of a substitute.
app.put("/api/sections/:id/facilitators", requireAdmin, async (req, res) => {
  const sectionId = Number(req.params.id);
  const { primaryId, substituteId, expected } = req.body || {};
  const ids = [primaryId, substituteId];
  if (!Number.isSafeInteger(sectionId) || ids.some((id) => id !== null && (!Number.isSafeInteger(id) || id < 1))) {
    return res.status(400).json({ error: "Select a valid section and facilitator." });
  }
  if (substituteId && (!primaryId || primaryId === substituteId)) {
    return res.status(400).json({ error: "Choose a primary facilitator and a different substitute." });
  }
  await changeStaff(async () => {
    const section = await db.prepare("SELECT name FROM sections WHERE id = ?").get(sectionId);
    if (!section) throw new StaffingError("This section no longer exists.");
    const current = await sectionStaff(sectionId);
    const snapshot = current.map((person) => [person.id, person.facilitator_slot]);
    if (JSON.stringify(expected) !== JSON.stringify(snapshot)) {
      throw new StaffingError("Assignments have changed. Refresh Sections and try again.");
    }
    const selected = [];
    for (const [index, id] of ids.entries()) {
      if (!id) continue;
      const person = await db.prepare("SELECT id, full_name, role, section_id, facilitator_slot FROM users WHERE id = ?").get(id);
      if (person?.role !== "facilitator") throw new StaffingError("Choose an existing facilitator account.");
      if (person.section_id && person.section_id !== sectionId) {
        if (req.body.moveFrom?.[id] !== person.section_id) throw new StaffingError("Confirm the move from the facilitator’s current section.");
        await checkDeparture(person);
        await db.prepare("DELETE FROM scanner_permissions WHERE granted_by_user_id = ?").run(id);
      }
      selected.push({ ...person, slot: index ? "substitute" : "primary" });
    }
    for (const person of current) {
      if (!ids.includes(person.id)) await db.prepare("DELETE FROM scanner_permissions WHERE granted_by_user_id = ?").run(person.id);
    }
    await db.prepare("UPDATE users SET section_id = NULL, facilitator_slot = NULL WHERE role = 'facilitator' AND section_id = ?").run(sectionId);
    for (const person of selected) {
      await db.prepare("UPDATE users SET section_id = ?, facilitator_slot = ? WHERE id = ?").run(sectionId, person.slot, person.id);
    }
    req.audit = { details: `${section.name} · ${selected.map((p) => `${p.slot} – ${p.full_name}`).join(", ") || "Unassigned"}` };
  });
  res.json({ ok: true });
});

app.post("/api/sections", requireAdmin, async (req, res) => {
  const name = tidySectionName(typeof req.body?.name === "string" ? req.body.name : "");
  const problem = await sectionNameProblem(name);
  if (problem) return res.status(problem.status).json({ error: problem.error });
  try {
    const result = await db.prepare("INSERT INTO sections (name) VALUES (?) RETURNING id").run(name);
    res.status(201).json({ id: Number(result.lastInsertRowid), name });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") return res.status(409).json({ error: "That section already exists." });
    throw error;
  }
});

app.patch("/api/sections/:id", requireAdmin, async (req, res) => {
  const section = await db.prepare("SELECT id, name FROM sections WHERE id = ?").get(Number(req.params.id));
  if (!section) return res.status(404).json({ error: "Section not found." });
  const name = tidySectionName(typeof req.body?.name === "string" ? req.body.name : "");
  const problem = await sectionNameProblem(name, section.id);
  if (problem) return res.status(problem.status).json({ error: problem.error });
  if (name === section.name) return res.json({ ok: true, name });
  try {
    await db.prepare("UPDATE sections SET name = ? WHERE id = ?").run(name, section.id);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") return res.status(409).json({ error: "That section already exists." });
    throw error;
  }
  req.audit = { details: `${section.name} → ${name}` };
  res.json({ ok: true, name });
});

// Merges sections whose names differ only in spaces, punctuation, or capital letters (for example SECTION A and
// SECTIONA, made before names were compared this way). Everyone and everything in them moves to the kept section,
// which takes the tidy form of its name; the others are deleted.
app.post("/api/sections/merge", requireAdmin, async (req, res) => {
  const keepId = Number(req.body?.keepId);
  const sections = await db.prepare("SELECT id, name FROM sections").all();
  const keep = sections.find((section) => section.id === keepId);
  if (!keep) return res.status(404).json({ error: "Choose the section to keep." });
  const others = sections.filter((section) => section.id !== keep.id && sectionKey(section.name) === sectionKey(keep.name));
  if (!others.length) return res.status(409).json({ error: `${keep.name} has no duplicate sections to merge.` });
  const name = tidySectionName(keep.name);
  let movedStudents = 0;
  await changeStaff(async () => {
    let staffed = false;
    for (const section of [keep, ...others]) {
      if (!(await sectionStaff(section.id)).length) continue;
      if (staffed) throw new StaffingError("Keep facilitators in just one of the duplicate sections before merging.");
      staffed = true;
    }
    const keptPermission = await db.prepare("SELECT section_id FROM scanner_permissions WHERE section_id = ?").get(keep.id);
    for (const other of others) {
      movedStudents += Number((await db.prepare("SELECT COUNT(*) AS count FROM users WHERE section_id = ? AND role = 'student'").get(other.id)).count);
      await db.prepare("UPDATE users SET section_id = ? WHERE section_id = ?").run(keep.id, other.id);
      await db.prepare("UPDATE assignments SET section_id = ? WHERE section_id = ?").run(keep.id, other.id);
      // A section has one scanner permission: the kept section's stays; otherwise the first one found moves over.
      const permission = await db.prepare("SELECT section_id FROM scanner_permissions WHERE section_id = ?").get(other.id);
      if (permission && !keptPermission && !(await db.prepare("SELECT section_id FROM scanner_permissions WHERE section_id = ?").get(keep.id))) {
        await db.prepare("UPDATE scanner_permissions SET section_id = ? WHERE section_id = ?").run(keep.id, other.id);
      } else {
        await db.prepare("DELETE FROM scanner_permissions WHERE section_id = ?").run(other.id);
      }
      await db.prepare("DELETE FROM sections WHERE id = ?").run(other.id);
    }
    if (name !== keep.name) await db.prepare("UPDATE sections SET name = ? WHERE id = ?").run(name, keep.id);
  });
  req.audit = { details: `${others.map((section) => section.name).join(", ")} → ${name} (${movedStudents} student${movedStudents === 1 ? "" : "s"} moved)` };
  res.json({ ok: true, name, merged: others.map((section) => section.name), movedStudents });
});

app.delete("/api/sections/:id", requireAdmin, async (req, res) => {
  const section = await db.prepare("SELECT id, name FROM sections WHERE id = ?").get(Number(req.params.id));
  if (!section) return res.status(404).json({ error: "Section not found." });
  const students = (await db.prepare("SELECT COUNT(*) AS count FROM users WHERE section_id = ? AND role = 'student'").get(section.id)).count;
  const activities = (await db.prepare("SELECT COUNT(*) AS count FROM assignments WHERE section_id = ?").get(section.id)).count;
  if (students || activities) {
    const parts = [];
    if (students) parts.push(`move its ${students} student${students === 1 ? "" : "s"} to another section`);
    if (activities) parts.push(`delete its ${activities} activit${activities === 1 ? "y" : "ies"}`);
    return res.status(409).json({ error: `Before deleting ${section.name}, ${parts.join(" and ")}.` });
  }
  await changeStaff(async () => {
    await db.prepare("UPDATE users SET section_id = NULL, facilitator_slot = NULL WHERE section_id = ?").run(section.id);
    await db.prepare("DELETE FROM scanner_permissions WHERE section_id = ?").run(section.id);
    await db.prepare("DELETE FROM sections WHERE id = ?").run(section.id);
  });
  req.audit = { details: section.name };
  res.json({ ok: true });
});

app.get("/api/users", requireAuth, async (req, res) => {
  let filter;
  let parameters;
  if (req.user.role === "admin") {
    filter = "1 = 1";
    parameters = [];
  } else if (req.user.role === "facilitator") {
    filter = "users.role = 'student' AND users.section_id = ?";
    parameters = [req.user.sectionId || -1];
  } else {
    filter = "users.id = ?";
    parameters = [req.user.id];
  }
  const users = await db.prepare(`
    SELECT users.id, users.username, users.full_name, users.role, users.program, users.section_id,
           users.facilitator_slot, sections.name AS section_name, users.qr_token, users.student_number,
           users.last_name, users.first_name, users.middle_name, users.name_suffix, users.course, users.year_level, users.category,
           CASE WHEN scanner_permissions.student_user_id IS NULL THEN 0 ELSE 1 END AS can_scan
    FROM users LEFT JOIN sections ON sections.id = users.section_id
    LEFT JOIN scanner_permissions ON scanner_permissions.student_user_id = users.id
    WHERE ${filter}
    ORDER BY LOWER(users.full_name)
  `).all(...parameters);
  res.json(users.map(({ qr_token, ...user }) => ({
    ...user,
    canScan: Boolean(user.can_scan),
    qrToken: req.user.role === "admin" ? qr_token : undefined
  })));
});

app.get("/api/users/:id/report", requireAuth, async (req, res) => {
  if (!["admin", "facilitator"].includes(req.user.role)) {
    return res.status(403).json({ error: "Staff access is required to view student reports." });
  }
  const studentId = Number(req.params.id);
  const student = await db.prepare(`
    SELECT users.id, users.username, users.full_name, users.program, users.category, users.created_at,
           sections.name AS section_name, users.section_id
    FROM users LEFT JOIN sections ON sections.id = users.section_id
    WHERE users.id = ? AND users.role = 'student'
  `).get(studentId);
  if (!student) return res.status(404).json({ error: "Student not found." });
  if (req.user.role === "facilitator" && student.section_id !== req.user.sectionId) {
    return res.status(403).json({ error: "You can view reports only for students in your assigned section." });
  }
  const records = await db.prepare(`
    SELECT session_date, semester, check_in, check_out, status, voided_at
    FROM attendance WHERE user_id = ? ORDER BY session_date DESC
  `).all(studentId);
  const enrolledDate = new Intl.DateTimeFormat("en-CA", { timeZone })
    .format(new Date(`${student.created_at.replace(" ", "T")}Z`));
  const today = sessionDateAndClock().date;
  const calendar = await loadSessionCalendar();
  const history = [];
  const standingsByDate = new Map();
  for (const record of [...records].sort((a, b) => a.session_date.localeCompare(b.session_date))) {
    if (!record.voided_at && ["present", "late"].includes(record.status)) history.push(record);
    standingsByDate.set(
      record.session_date,
      calculateStanding(enrolledDate, record.session_date, today, history, calendar.isNoSession)
    );
  }
  res.json({
    student,
    records: records.map((record) => ({ ...record, ...standingsByDate.get(record.session_date) }))
  });
});

app.post("/api/users", requireAuth, async (req, res) => {
  const body = req.body || {};
  const isAdmin = req.user.role === "admin";
  const isFacilitator = req.user.role === "facilitator";
  const role = isFacilitator ? "student" : body.role;
  const category = role === "student" ? normalizeCategory(body.category) : "";
  if (category === null) return res.status(400).json({ error: categoryRule });
  const resolvedProgram = programWithCategory(body.program === undefined || body.program === "" ? "" : body.program, category, "CWTS");
  if (resolvedProgram.error) return res.status(400).json({ error: resolvedProgram.error });
  const program = resolvedProgram.program || "CWTS";
  if (role === "student" && !await validProgram(program)) return res.status(400).json({ error: programRule });
  const email = body.email;
  const password = body.password;
  const sectionId = body.sectionId;
  const fullName = fullNameFromParts(body);
  if (!isAdmin && !(isFacilitator && role === "student")) {
    return res.status(403).json({ error: "Only admins can create non-student accounts." });
  }
  if (isFacilitator && !req.user.sectionId) {
    return res.status(409).json({ error: "Ask an admin to assign your facilitator account to a section first." });
  }
  if (!validInstitutionalEmail(email) || !validName(fullName) || !validPassword(password) || !validNameParts(body) ||
      !["student", "facilitator", "admin"].includes(role)) {
    return res.status(400).json({ error: "Enter a valid email, last name, first name, and a password of at least 10 characters. Middle name and suffix are optional." });
  }
  let numericSectionId = null;
  if (role === "student" || (role === "facilitator" && sectionId != null && sectionId !== "")) {
    numericSectionId = isFacilitator ? req.user.sectionId : Number(sectionId);
    if (!Number.isInteger(numericSectionId) ||
        !await db.prepare("SELECT 1 FROM sections WHERE id = ?").get(numericSectionId)) {
      return res.status(400).json({ error: `Select a valid section for this ${role}.` });
    }
  }
  const username = normalizeInstitutionalEmail(email);
  if (await db.prepare("SELECT 1 FROM users WHERE LOWER(username) = LOWER(?)").get(username)) {
    return res.status(409).json({ error: "That email is already in use." });
  }
  const studentNumber = role === "student" ? normalizeStudentNumber(body.studentNumber) : null;
  if (studentNumber === false) return res.status(400).json({ error: studentNumberRule });
  if (studentNumber && await db.prepare("SELECT 1 FROM users WHERE student_number = ?").get(studentNumber)) {
    return res.status(409).json({ error: "That school ID number is already used by another student." });
  }
  const course = role === "student" ? normalizeCourse(body.course) : null;
  if (course === false) return res.status(400).json({ error: courseRule });
  const yearLevel = role === "student" ? normalizeYearLevel(body.yearLevel) : null;
  if (yearLevel === false) return res.status(400).json({ error: yearLevelRule });
  const qrToken = role === "student" ? crypto.randomBytes(24).toString("base64url") : null;
  try {
    const insert = async () => {
      const slot = role === "facilitator" ? await checkStaffing(null, numericSectionId, body.facilitatorSlot) : null;
      return db.prepare(`
        INSERT INTO users (username, full_name, password_hash, role, program, section_id, facilitator_slot, qr_token, student_number,
                           last_name, first_name, middle_name, name_suffix, course, year_level, category, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING id
      `).run(username, fullName.trim(), hashPassword(password), role, role === "student" ? program : "CWTS", numericSectionId, slot, qrToken, studentNumber,
        ...namePartValues(body), course, yearLevel, category || null, databaseTimestamp());
    };
    const result = role === "facilitator" ? await changeStaff(insert) : await insert();
    req.audit = { details: `${fullName.trim()} (${username}) · ${role}` };
    res.status(201).json({ id: Number(result.lastInsertRowid), username, fullName: fullName.trim(), role, ...(role === "student" ? { program } : {}) });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "That email is already in use." });
    }
    throw error;
  }
});

// The number printed under the barcode on the student's school ID card, so the card can be scanned.
const studentNumberRule = "School ID numbers can use letters, digits, and hyphens (up to 30 characters).";
// A school ID number is a protected record: once saved it cannot be edited or removed.
const studentNumberLocked = "A school ID number cannot be edited or removed once it is saved.";
function normalizeStudentNumber(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return false;
  const number = value.trim().toUpperCase();
  if (!number) return null;
  return /^[A-Z0-9][A-Z0-9-]{0,29}$/.test(number) ? number : false;
}

app.patch("/api/users/:id/student-number", requireAuth, async (req, res) => {
  if (!["admin", "facilitator"].includes(req.user.role)) {
    return res.status(403).json({ error: "Only admins and facilitators can set school ID numbers." });
  }
  const student = await db.prepare("SELECT id, section_id, student_number FROM users WHERE id = ? AND role = 'student'").get(Number(req.params.id));
  if (!student) return res.status(404).json({ error: "Student not found." });
  if (req.user.role === "facilitator" && student.section_id !== req.user.sectionId) {
    return res.status(403).json({ error: "You can set school ID numbers only for students in your assigned section." });
  }
  if (student.student_number) return res.status(409).json({ error: studentNumberLocked });
  const studentNumber = normalizeStudentNumber(req.body?.studentNumber ?? "");
  if (studentNumber === false) return res.status(400).json({ error: studentNumberRule });
  if (!studentNumber) return res.status(400).json({ error: "Enter the school ID number." });
  if (studentNumber && await db.prepare("SELECT 1 FROM users WHERE student_number = ? AND id <> ?").get(studentNumber, student.id)) {
    return res.status(409).json({ error: "That school ID number is already used by another student." });
  }
  try {
    await db.prepare("UPDATE users SET student_number = ? WHERE id = ?").run(studentNumber, student.id);
    req.audit = { details: `${(await db.prepare("SELECT full_name FROM users WHERE id = ?").get(student.id)).full_name}: ${studentNumber || "removed"}` };
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "That school ID number is already used by another student." });
    }
    throw error;
  }
  res.json({ ok: true, studentNumber });
});

// Assigns a facilitator to a section, moves them, or unassigns them (sectionId null or "").
app.patch("/api/users/:id/section", requireAdmin, async (req, res) => {
  const userId = Number(req.params.id);
  const unassign = req.body?.sectionId === null || req.body?.sectionId === "";
  const sectionId = unassign ? null : Number(req.body?.sectionId);
  const target = await db.prepare("SELECT id, role, section_id, facilitator_slot, full_name FROM users WHERE id = ?").get(userId);
  if (!target || target.role !== "facilitator") return res.status(404).json({ error: "Facilitator account not found." });
  const section = unassign ? null : Number.isInteger(sectionId) ? await db.prepare("SELECT name FROM sections WHERE id = ?").get(sectionId) : null;
  if (!unassign && !section) return res.status(400).json({ error: "Select a valid section." });
  await changeStaff(async () => {
    await verifyStaffRecord(target);
    const slot = await checkStaffing(target, sectionId, req.body?.facilitatorSlot);
    if (target.section_id !== sectionId) {
      await db.prepare("DELETE FROM scanner_permissions WHERE granted_by_user_id = ?").run(userId);
    }
    await db.prepare("UPDATE users SET section_id = ?, facilitator_slot = ? WHERE id = ?").run(sectionId, slot, userId);
  });
  req.audit = {
    action: unassign ? "Unassigned a facilitator" : "Assigned a facilitator",
    details: unassign ? target.full_name : `${target.full_name} → ${section.name}`
  };
  res.json({ ok: true });
});

// ---------- Student import (admin) ----------
const maxImportRows = 1000;

function normalizeProgramName(value, programs) {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!text) return "";
  const exact = programs.find(({ code, name }) => code.toLowerCase() === text || name.toLowerCase() === text);
  if (exact) return exact.code;
  if (text === "cwts" || text.startsWith("civic")) return "CWTS";
  if (text === "lts" || text.startsWith("literacy")) return "LTS";
  if (text === "rotc" || text.startsWith("reserve officer")) return "ROTC";
  return null;
}

function importText(value, max = 300) {
  if (value === undefined || value === null) return "";
  return String(value).trim().slice(0, max);
}

// Checks every row first. With dryRun the result is a preview; otherwise valid rows are created
// and rows with problems are reported and left out.
app.post("/api/users/import", requireAdmin, async (req, res) => {
  const body = req.body || {};
  const rows = Array.isArray(body.students) ? body.students : [];
  if (!rows.length) return res.status(400).json({ error: "The file has no student rows." });
  if (rows.length > maxImportRows) {
    return res.status(400).json({ error: `Import up to ${maxImportRows.toLocaleString("en-US")} students at a time. Split the file and import each part.` });
  }
  const dryRun = body.dryRun === true;
  const createSections = body.createSections === true;
  const defaultSection = importText(body.defaultSection, 80);
  const programs = await listPrograms();
  const defaultProgram = normalizeProgramName(body.defaultProgram, programs) || "CWTS";

  const sectionsByName = new Map((await db.prepare("SELECT id, name FROM sections").all())
    .map((section) => [sectionKey(section.name), section]));
  const usedEmails = new Set((await db.prepare("SELECT LOWER(username) AS username FROM users").all()).map((user) => user.username));
  const usedNumbers = new Set((await db.prepare("SELECT student_number FROM users WHERE student_number IS NOT NULL").all())
    .map((user) => user.student_number));
  const fileEmails = new Set();
  const fileNumbers = new Set();
  const newSections = new Map();

  const results = rows.map((raw, index) => {
    const row = raw && typeof raw === "object" ? raw : {};
    const parts = {
      lastName: importText(row.lastName, 80),
      firstName: importText(row.firstName, 80),
      middleName: importText(row.middleName, 80),
      suffix: importText(row.suffix, 20)
    };
    const fullName = fullNameFromParts(parts);
    const email = normalizeInstitutionalEmail(importText(row.email, 254));
    const categoryText = importText(row.category, 60);
    let category = normalizeCategory(categoryText);
    let programValue = normalizeProgramName(importText(row.program, 60), programs);
    // "ROTC" written as the category means the ROTC program.
    if (category === null && normalizeProgramName(categoryText, programs) === "ROTC" && (programValue === "" || programValue === "ROTC")) {
      category = "";
      programValue = "ROTC";
    }
    const resolvedProgram = category === null || programValue === null ? { program: programValue } : programWithCategory(programValue, category, defaultProgram);
    const program = programValue === null ? null : resolvedProgram.error ? programValue : resolvedProgram.program || defaultProgram;
    const sectionName = sectionsByName.get(sectionKey(importText(row.section, 80) || defaultSection))?.name || tidySectionName(importText(row.section, 80) || defaultSection);
    const studentNumber = normalizeStudentNumber(importText(row.studentNumber, 60));
    const course = normalizeCourse(importText(row.course, 60));
    const yearLevel = normalizeYearLevel(importText(row.yearLevel, 20));
    const password = typeof row.password === "string" ? row.password.trim() : "";
    const result = {
      line: Number.isInteger(row.line) ? row.line : index + 2,
      fullName,
      email,
      program: program || importText(row.program, 60),
      category: category || categoryText,
      section: sectionName,
      studentNumber: studentNumber || importText(row.studentNumber, 60),
      course: course || importText(row.course, 60),
      yearLevel: yearLevel || importText(row.yearLevel, 20),
      status: "ready",
      message: ""
    };
    const fail = (message, status = "error") => Object.assign(result, { status, message });
    if (!parts.lastName || !parts.firstName) return fail("Last name and first name are required.");
    if (!validName(fullName) || !validNameParts(parts)) return fail("The name is too short or too long.");
    if (!email) return fail("Email is missing.");
    if (!validInstitutionalEmail(email)) return fail("The email is not valid.");
    if (usedEmails.has(email)) return fail("An account with this email already exists.", "skipped");
    if (fileEmails.has(email)) return fail("This email appears more than once in the file.");
    if (!program) return fail(programRule);
    if (category === null) return fail(categoryRule);
    if (resolvedProgram.error) return fail(resolvedProgram.error);
    if (studentNumber === false) return fail(studentNumberRule);
    if (studentNumber && (usedNumbers.has(studentNumber) || fileNumbers.has(studentNumber))) {
      return fail("This school ID number is already used by another student.");
    }
    if (course === false) return fail(courseRule);
    if (yearLevel === false) return fail(yearLevelRule);
    if (password && !validPassword(password)) return fail("A password in the file must be at least 10 characters.");
    if (!sectionName) return fail("Section is missing. Add a Section column or choose a default section.");
    if (!sectionKey(sectionName)) return fail("Section name must include a letter or number.");
    if (!sectionsByName.has(sectionKey(sectionName))) {
      if (!createSections) return fail(`Section "${sectionName}" does not exist.`);
      if (!newSections.has(sectionKey(sectionName))) newSections.set(sectionKey(sectionName), tidySectionName(sectionName));
      result.newSection = true;
    }
    fileEmails.add(email);
    if (studentNumber) fileNumbers.add(studentNumber);
    result.studentNumber = studentNumber || "";
    result.course = course || "";
    result.yearLevel = yearLevel || "";
    result.category = category;
    result.parts = parts;
    result.password = password;
    return result;
  });

  const summary = () => ({
    ready: results.filter((item) => item.status === "ready").length,
    created: results.filter((item) => item.status === "created").length,
    skipped: results.filter((item) => item.status === "skipped").length,
    errors: results.filter((item) => item.status === "error").length,
    newSections: [...newSections.values()]
  });
  const publicResult = ({ parts, password, ...item }) => item;
  if (dryRun) return res.json({ dryRun: true, summary: summary(), results: results.map(publicResult) });

  const toCreate = results.filter((item) => item.status === "ready");
  for (let start = 0; start < toCreate.length; start += 8) {
    await Promise.all(toCreate.slice(start, start + 8).map(async (item) => {
      if (!item.password) {
        item.password = generatePassword();
        item.generatedPassword = item.password;
      }
      item.passwordHash = await hashPasswordAsync(item.password);
    }));
  }
  await db.transaction(async () => {
    for (const name of newSections.values()) {
      await db.prepare("INSERT INTO sections (name) VALUES (?) ON CONFLICT DO NOTHING").run(name);
    }
    const sectionIds = new Map((await db.prepare("SELECT id, name FROM sections").all())
      .map((section) => [sectionKey(section.name), section.id]));
    // 50 students per statement keeps large imports well within Vercel's time limit.
    for (let start = 0; start < toCreate.length; start += 50) {
      const batch = toCreate.slice(start, start + 50);
      const createdAt = databaseTimestamp();
      const inserted = await db.prepare(`
        INSERT INTO users (username, full_name, password_hash, role, program, section_id, qr_token, student_number,
                           last_name, first_name, middle_name, name_suffix, course, year_level, category, created_at)
        VALUES ${batch.map(() => "(?, ?, ?, 'student', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}
        ON CONFLICT DO NOTHING
        RETURNING username
      `).all(...batch.flatMap((item) => [item.email, item.fullName, item.passwordHash, item.program,
        sectionIds.get(sectionKey(item.section)), crypto.randomBytes(24).toString("base64url"), item.studentNumber || null,
        ...namePartValues(item.parts), item.course || null, item.yearLevel || null, item.category || null, createdAt]));
      const createdEmails = new Set(inserted.map((row) => row.username));
      for (const item of batch) {
        Object.assign(item, createdEmails.has(item.email)
          ? { status: "created" }
          : { status: "skipped", message: "An account with this email or school ID was created at the same time.", generatedPassword: undefined });
      }
    }
  });
  const totals = summary();
  req.audit = {
    action: "Imported students",
    details: `${totals.created} created, ${totals.skipped} skipped, ${totals.errors} with problems${totals.newSections.length ? `; new sections: ${totals.newSections.join(", ")}` : ""}`
  };
  res.json({
    dryRun: false,
    summary: totals,
    results: results.map(({ passwordHash, ...item }) => publicResult(item))
  });
});

// ---------- Attendance sheet import (admin) ----------
// Reads back the printable attendance sheets (one per section): matches students by email or name,
// updates course, year, and program, creates new students that have an email, assigns the facilitator
// named in the heading, and records the TIME IN / TIME OUT written on the sheet for the sheet date.

function nameWords(value) {
  return String(value || "").normalize("NFC").toLocaleUpperCase("en-US")
    .replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
}

function nameKey(value) {
  return nameWords(value).sort().join(" ");
}

// "LAST, FIRST MIDDLE" from the sheet. A trailing "-" means no middle name; with three or more
// given-name words the last one is taken as the middle name.
function namePartsFromSheet(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  const title = (part) => part.toLocaleLowerCase("en-US").replace(/(^|[\s-])(\p{L})/gu, (match, space, letter) => space + letter.toLocaleUpperCase("en-US"));
  if (!text.includes(",")) {
    const words = text.split(" ");
    return { lastName: title(words.length > 1 ? words.pop() : ""), firstName: title(words.join(" ")), middleName: "", suffix: "" };
  }
  const lastName = text.slice(0, text.indexOf(",")).trim();
  let given = text.slice(text.indexOf(",") + 1).trim();
  const noMiddle = /\s-$|^-$/.test(given);
  given = given.replace(/\s*-$/, "").trim();
  const words = given.split(" ").filter(Boolean);
  const middleName = !noMiddle && words.length >= 3 ? words.pop() : "";
  return { lastName: title(lastName), firstName: title(words.join(" ")), middleName: title(middleName), suffix: "" };
}

// Accepts "7:55 AM", "1:05 pm", "13:05", or "7:55". Without AM/PM, 1–6 o'clock is read as afternoon.
function sheetTime(value) {
  const text = String(value || "").trim().toUpperCase().replace(/\./g, "");
  if (!text) return "";
  const match = text.match(/^(\d{1,2})[:;](\d{2})(?:[:;](\d{2}))?\s*(AM|PM|A|P)?$/);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const marker = match[4]?.[0];
  if (minutes > 59 || hours > 23 || (marker && (hours < 1 || hours > 12))) return null;
  if (marker === "P" && hours < 12) hours += 12;
  if (marker === "A" && hours === 12) hours = 0;
  if (!marker && hours >= 1 && hours <= 6) hours += 12;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00`;
}

function sheetTimeLabel(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours >= 12 ? "PM" : "AM"}`;
}

app.post("/api/attendance-sheets/import", requireAdmin, async (req, res) => {
  const body = req.body || {};
  const sheets = Array.isArray(body.sheets) ? body.sheets.slice(0, 100) : [];
  if (!sheets.length) return res.status(400).json({ error: "No attendance sheets were found in the file." });
  const totalRows = sheets.reduce((total, sheet) => total + (Array.isArray(sheet?.rows) ? sheet.rows.length : 0), 0);
  if (totalRows > maxImportRows) {
    return res.status(400).json({ error: `Import up to ${maxImportRows.toLocaleString("en-US")} students at a time. Split the file and import each part.` });
  }
  const dryRun = body.dryRun === true;
  const createSections = body.createSections === true;
  const programs = await listPrograms();
  const defaultProgram = normalizeProgramName(body.defaultProgram, programs) || "CWTS";
  const today = sessionDateAndClock().date;

  const sections = await db.prepare("SELECT id, name FROM sections").all();
  const sectionByName = new Map(sections.map((section) => [sectionKey(section.name), section]));
  const users = await db.prepare(`
    SELECT id, username, full_name, role, program, section_id, facilitator_slot, course, year_level, student_number, category
    FROM users
  `).all();
  const students = users.filter((user) => user.role === "student");
  const facilitators = users.filter((user) => user.role === "facilitator");
  const plannedSections = new Set();
  const plannedFacilitators = new Set();
  const userByEmail = new Map(users.map((user) => [user.username.toLowerCase(), user]));
  const studentsByKey = new Map();
  students.forEach((student) => {
    const key = nameKey(student.full_name);
    studentsByKey.set(key, [...(studentsByKey.get(key) || []), student]);
  });
  const usedStudents = new Set();
  const newEmails = new Set();
  const newSections = new Map();
  const schedules = new Map();
  const attendanceByDate = new Map();
  const attendanceFor = async (date, userId) => {
    if (!attendanceByDate.has(date)) {
      const rows = await db.prepare("SELECT * FROM attendance WHERE session_date = ?").all(date);
      attendanceByDate.set(date, new Map(rows.map((row) => [row.user_id, row])));
    }
    return attendanceByDate.get(date).get(userId) || null;
  };
  const scheduleFor = async (date, program) => {
    const key = `${date}|${program}`;
    if (!schedules.has(key)) schedules.set(key, await getSessionSchedule(date, program));
    return schedules.get(key);
  };

  const sheetResults = [];
  for (const sheet of sheets) {
    const tab = importText(sheet?.tab, 60);
    const headingSection = importText(sheet?.section, 80);
    const date = typeof sheet?.date === "string" ? sheet.date : "";
    const result = { tab, section: headingSection, date, sectionStatus: "", facilitator: null, problems: [], rows: [] };
    sheetResults.push(result);

    // Section: as written, or without the "SECTION " the downloaded sheet adds in front.
    const bare = headingSection.replace(/^section\s+/i, "").trim();
    let section = sectionByName.get(sectionKey(headingSection)) || sectionByName.get(sectionKey(bare)) || null;
    if (!headingSection) {
      result.problems.push("The heading does not name a section (expected \"SECTION … FACILITATOR (NAME)\").");
    } else if (section) {
      result.section = section.name;
      result.sectionStatus = "existing";
    } else if (createSections) {
      const name = newSections.get(sectionKey(headingSection))?.name || tidySectionName(headingSection.replace(/^SECTION\b/i, "Section"));
      newSections.set(sectionKey(headingSection), { name });
      result.section = name;
      result.sectionStatus = "new";
    } else {
      result.problems.push(`Section "${headingSection}" does not exist. Create it first, or tick "Create sections from the file".`);
    }
    const sectionUsable = Boolean(section || result.sectionStatus === "new");

    // Date of the sheet, for TIME IN / TIME OUT.
    const dateUsable = isValidDateString(date) && date <= today;
    if (!date) result.problems.push("The sheet date could not be read, so times on this sheet are not recorded.");
    else if (!isValidDateString(date)) result.problems.push("The sheet date is not a valid date, so times are not recorded.");
    else if (date > today) result.problems.push("The sheet date is in the future, so times are not recorded.");

    // Facilitator named in the heading.
    const facilitatorNames = (Array.isArray(sheet?.facilitators) ? sheet.facilitators : [])
      .map((name) => importText(name, 120)).filter((name) => name && !/^not assigned$/i.test(name));
    result.facilitator = { names: facilitatorNames, items: [] };
    for (const name of facilitatorNames) {
      const words = new Set(nameWords(name));
      const matches = facilitators.filter((facilitator) => {
        const own = nameWords(facilitator.full_name);
        return own.length && own.every((word) => words.has(word));
      });
      if (matches.length !== 1) {
        result.facilitator.items.push({ name, status: "problem", message: matches.length ? "More than one facilitator account matches this name." : "No facilitator account has this name. Create it in User management, then import again." });
        continue;
      }
      const facilitator = matches[0];
      if (!sectionUsable) {
        result.facilitator.items.push({ name: facilitator.full_name, status: "problem", message: "The section is missing, so the facilitator is not assigned." });
      } else if (section && facilitator.section_id === section.id) {
        result.facilitator.items.push({ name: facilitator.full_name, id: facilitator.id, status: "same", message: "Already assigned to this section." });
      } else if (plannedSections.has(sectionKey(result.section)) || plannedFacilitators.has(facilitator.id)
          || (section && facilitators.some((person) => person.section_id === section.id))
          || (facilitator.section_id && facilitator.facilitator_slot === "primary" &&
              facilitators.some((person) => person.id !== facilitator.id && person.section_id === facilitator.section_id))) {
        result.facilitator.items.push({ name: facilitator.full_name, status: "problem", message: "Conflicting assignment. Choose the primary and optional substitute in Sections." });
      } else {
        plannedSections.add(sectionKey(result.section));
        plannedFacilitators.add(facilitator.id);
        const from = sections.find((item) => item.id === facilitator.section_id)?.name;
        result.facilitator.items.push({ name: facilitator.full_name, id: facilitator.id, status: "assign", previousSectionId: facilitator.section_id || null, message: from ? `Will move from ${from} to this section.` : "Will be assigned to this section." });
      }
    }

    // Student rows.
    for (const raw of Array.isArray(sheet?.rows) ? sheet.rows : []) {
      const row = raw && typeof raw === "object" ? raw : {};
      const name = importText(row.name, 200);
      const email = normalizeInstitutionalEmail(importText(row.email, 254));
      const item = { line: Number.isInteger(row.line) ? row.line : null, name, email, status: "", changes: [], message: "", attendance: "" };
      result.rows.push(item);
      const fail = (message) => Object.assign(item, { status: "problem", message });
      if (!name && !email) { fail("The row has no name."); continue; }
      if (!sectionUsable) { fail("The sheet's section is missing."); continue; }

      const course = normalizeCourse(importText(row.course, 60));
      const yearLevel = normalizeYearLevel(importText(row.yearLevel, 20));
      const programText = importText(row.program, 60);
      let program = normalizeProgramName(programText, programs);
      const categoryText = importText(row.category, 60);
      let category = normalizeCategory(categoryText);
      if (category === null && normalizeProgramName(categoryText, programs) === "ROTC" && (!program || program === "ROTC")) {
        category = "";
        program = "ROTC";
      }
      const timeIn = sheetTime(row.timeIn);
      const timeOut = sheetTime(row.timeOut);
      const notes = [];
      if (course === false) notes.push(`Course "${importText(row.course, 60)}" was ignored: ${courseRule}`);
      if (yearLevel === false) notes.push(`Year "${importText(row.yearLevel, 20)}" was ignored: ${yearLevelRule}`);
      if (programText && !program) notes.push(`Program "${programText}" is not in the program list and was ignored.`);
      if (category === null) { notes.push(`Category "${categoryText}" was ignored: ${categoryRule}`); category = ""; }
      if (timeIn === null) notes.push(`TIME IN "${importText(row.timeIn, 20)}" could not be read.`);
      if (timeOut === null) notes.push(`TIME OUT "${importText(row.timeOut, 20)}" could not be read.`);

      // Find the student: by email first, then by name (preferring this section).
      let student = null;
      if (email) {
        const byEmail = userByEmail.get(email);
        if (byEmail && byEmail.role !== "student") { fail(`${email} belongs to a ${byEmail.role} account, not a student.`); continue; }
        student = byEmail || null;
      }
      if (!student && name) {
        const candidates = studentsByKey.get(nameKey(name)) || [];
        const inSection = section ? candidates.filter((candidate) => candidate.section_id === section.id) : [];
        const pick = inSection.length === 1 ? inSection : candidates;
        if (pick.length > 1) { fail("More than one student has this name. Add their email in the Email column to choose one."); continue; }
        student = pick[0] || null;
      }
      if (student && usedStudents.has(student.id)) { fail("This student appears more than once in the file."); continue; }

      if (student) {
        usedStudents.add(student.id);
        item.status = "matched";
        item.studentId = student.id;
        item.name = student.full_name;
        item.email = student.username;
        item.update = {};
        if (course && course !== student.course) { item.update.course = course; item.changes.push(`course ${student.course || "—"} → ${course}`); }
        if (yearLevel && yearLevel !== student.year_level) { item.update.yearLevel = yearLevel; item.changes.push(`year ${student.year_level || "—"} → ${yearLevel}`); }
        // A category written on the sheet sets its program; with no category written, the student's own
        // category still decides, so a program that does not fit it is not applied.
        const keptCategory = category || student.category || "";
        const resolved = programWithCategory(program || "", keptCategory, student.program);
        let newProgram = program;
        if (resolved.error) {
          notes.push(category ? `${resolved.error} The category and program were not changed.` : `${resolved.error} The program was not changed.`);
          newProgram = null;
          category = "";
        } else if (categoryProgram(keptCategory)) {
          newProgram = resolved.program;
        }
        if (category && category !== student.category) { item.update.category = category; item.changes.push(`category ${student.category || "—"} → ${category}`); }
        if (newProgram && newProgram !== student.program) { item.update.program = newProgram; item.changes.push(`program ${student.program} → ${newProgram}`); }
        if (!section || student.section_id !== section.id) {
          item.update.section = true;
          item.changes.push(`section ${sections.find((entry) => entry.id === student.section_id)?.name || "none"} → ${result.section}`);
        }
        item.program = item.update.program || student.program;
      } else {
        if (!email) { fail("Not found in the app. Add the student's email in the Email column to create the account."); continue; }
        if (!validInstitutionalEmail(email)) { fail("The email is not a valid email."); continue; }
        if (newEmails.has(email)) { fail("This email appears more than once in the file."); continue; }
        const parts = namePartsFromSheet(name);
        if (!parts.lastName || !parts.firstName || !validNameParts(parts)) { fail("Write the name as LAST, FIRST MIDDLE to create the account."); continue; }
        newEmails.add(email);
        item.status = "new";
        item.parts = parts;
        item.name = fullNameFromParts(parts);
        const resolved = programWithCategory(program || "", category || "", defaultProgram);
        if (resolved.error) { notes.push(`${resolved.error} The category was left blank.`); category = ""; }
        item.program = (resolved.error ? program : resolved.program) || defaultProgram;
        item.category = category || null;
        item.course = course || null;
        item.yearLevel = yearLevel || null;
        item.changes.push(`new student: last name ${parts.lastName}, first name ${parts.firstName}${parts.middleName ? `, middle name ${parts.middleName}` : ""}`);
      }

      // Attendance for the sheet date.
      if ((timeIn || timeOut) && dateUsable) {
        const existing = item.studentId ? await attendanceFor(date, item.studentId) : null;
        if (existing?.voided_at) {
          notes.push("Attendance for this date was voided in the app, so the sheet's times were not recorded.");
        } else {
          const plan = { checkIn: null, checkOut: null };
          const kept = [];
          if (timeIn) {
            if (existing?.check_in) { if (existing.check_in.slice(0, 5) !== timeIn.slice(0, 5)) kept.push(`TIME IN ${sheetTimeLabel(existing.check_in)}`); }
            else plan.checkIn = timeIn;
          }
          if (timeOut) {
            if (existing?.check_out) { if (existing.check_out.slice(0, 5) !== timeOut.slice(0, 5)) kept.push(`TIME OUT ${sheetTimeLabel(existing.check_out)}`); }
            else plan.checkOut = timeOut;
          }
          if (plan.checkIn && plan.checkOut && plan.checkOut < plan.checkIn) {
            notes.push("TIME OUT is earlier than TIME IN, so TIME OUT was not recorded.");
            plan.checkOut = null;
          }
          if (plan.checkIn || plan.checkOut) {
            const schedule = await scheduleFor(date, item.program);
            plan.status = existing?.status || (plan.checkIn ? checkInStatus(plan.checkIn, schedule.onTimeUntil) : "late");
            plan.existingId = existing?.id || null;
            item.attendancePlan = plan;
            item.attendance = [plan.checkIn && `IN ${sheetTimeLabel(plan.checkIn)}`, plan.checkOut && `OUT ${sheetTimeLabel(plan.checkOut)}`].filter(Boolean).join(" · ") + ` (${plan.status})`;
          } else if (!kept.length) {
            item.attendance = "Already recorded";
          }
          if (kept.length) notes.push(`The app already has ${kept.join(" and ")} for this date; it was kept.`);
        }
      }
      item.message = notes.join(" ");
      if (item.status === "matched" && !item.changes.length && !item.attendancePlan) item.status = "unchanged";
    }
  }

  const summarize = () => {
    const rows = sheetResults.flatMap((sheet) => sheet.rows);
    return {
      sheets: sheetResults.length,
      matched: rows.filter((row) => ["matched", "updated"].includes(row.status)).length,
      unchanged: rows.filter((row) => row.status === "unchanged").length,
      created: rows.filter((row) => ["new", "created"].includes(row.status)).length,
      problems: rows.filter((row) => row.status === "problem").length,
      attendance: rows.filter((row) => row.attendancePlan).length,
      facilitators: sheetResults.flatMap((sheet) => sheet.facilitator.items).filter((entry) => ["assign", "assigned"].includes(entry.status)).length,
      newSections: [...newSections.values()].map((entry) => entry.name)
    };
  };
  const publicSheets = () => sheetResults.map((sheet) => ({
    ...sheet,
    rows: sheet.rows.map(({ update, parts, attendancePlan, passwordHash, ...row }) => row)
  }));
  if (dryRun) return res.json({ dryRun: true, summary: summarize(), sheets: publicSheets() });

  const toCreate = sheetResults.flatMap((sheet) => sheet.rows.filter((row) => row.status === "new").map((row) => ({ row, sheet })));
  for (let start = 0; start < toCreate.length; start += 8) {
    await Promise.all(toCreate.slice(start, start + 8).map(async ({ row }) => {
      row.generatedPassword = generatePassword();
      row.passwordHash = await hashPasswordAsync(row.generatedPassword);
    }));
  }
  await changeStaff(async () => {
    for (const entry of newSections.values()) {
      await db.prepare("INSERT INTO sections (name) VALUES (?) ON CONFLICT DO NOTHING").run(entry.name);
    }
    const sectionIds = new Map((await db.prepare("SELECT id, name FROM sections").all()).map((item) => [sectionKey(item.name), item.id]));
    for (const sheet of sheetResults) {
      const sectionId = sectionIds.get(sectionKey(sheet.section));
      if (!sectionId) continue;
      for (const entry of sheet.facilitator.items.filter((item) => item.status === "assign")) {
        const person = facilitators.find((item) => item.id === entry.id);
        await verifyStaffRecord(person);
        await checkStaffing(person, sectionId, "primary");
        if (entry.previousSectionId) {
          await db.prepare("DELETE FROM scanner_permissions WHERE section_id = ? AND granted_by_user_id = ?").run(entry.previousSectionId, entry.id);
        }
        await db.prepare("UPDATE users SET section_id = ?, facilitator_slot = 'primary' WHERE id = ? AND role = 'facilitator'").run(sectionId, entry.id);
        entry.status = "assigned";
      }
      for (const row of sheet.rows) {
        if (row.status === "new") {
          const [created] = await db.prepare(`
            INSERT INTO users (username, full_name, password_hash, role, program, section_id, qr_token,
                               last_name, first_name, middle_name, name_suffix, course, year_level, category, created_at)
            VALUES (?, ?, ?, 'student', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT DO NOTHING
            RETURNING id
          `).all(row.email, row.name, row.passwordHash, row.program, sectionId, crypto.randomBytes(24).toString("base64url"),
            ...namePartValues(row.parts), row.course, row.yearLevel, row.category, databaseTimestamp());
          if (!created) {
            Object.assign(row, { status: "problem", message: "An account with this email was created at the same time.", generatedPassword: undefined, attendance: "" });
            continue;
          }
          row.studentId = created.id;
          row.status = "created";
        } else if (row.status === "matched") {
          const update = row.update;
          if (update.section) await db.prepare("DELETE FROM scanner_permissions WHERE student_user_id = ?").run(row.studentId);
          await db.prepare(`
            UPDATE users SET course = COALESCE(?, course), year_level = COALESCE(?, year_level), program = COALESCE(?, program),
                   category = COALESCE(?, category), section_id = CASE WHEN ? = 1 THEN ? ELSE section_id END
            WHERE id = ? AND role = 'student'
          `).run(update.course || null, update.yearLevel || null, update.program || null, update.category || null, update.section ? 1 : 0, sectionId, row.studentId);
          row.status = "updated";
        }
        const plan = row.attendancePlan;
        if (!plan || !row.studentId) continue;
        const semester = getSemesterNumberForDate(sheet.date);
        if (plan.existingId) {
          await db.prepare(`
            UPDATE attendance SET check_in = COALESCE(check_in, ?), check_out = COALESCE(check_out, ?)
            WHERE id = ? AND voided_at IS NULL
          `).run(plan.checkIn, plan.checkOut, plan.existingId);
        } else {
          await db.prepare(`
            INSERT INTO attendance (user_id, session_date, semester, check_in, check_out, status)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT DO NOTHING
          `).run(row.studentId, sheet.date, semester, plan.checkIn, plan.checkOut, plan.status);
        }
        // Attendance on the sheet date means the student was enrolled by then.
        const enrolledBy = `${sheet.date} 12:00:00`;
        await db.prepare("UPDATE users SET created_at = ? WHERE id = ? AND created_at > ?").run(enrolledBy, row.studentId, enrolledBy);
      }
    }
  });
  const totals = summarize();
  req.audit = {
    action: "Imported attendance sheets",
    details: `${totals.sheets} sheet(s): ${totals.matched} students updated, ${totals.created} created, ${totals.attendance} attendance times recorded, ${totals.facilitators} facilitator(s) assigned, ${totals.problems} row(s) with problems`
  };
  res.json({ dryRun: false, summary: totals, sheets: publicSheets() });
});

// ---------- Analytics and overall report (admins and facilitators) ----------
// Saturday-by-Saturday attendance, rates by section and program, standing, and assignment
// submissions for one semester. Facilitators see their own section. With ?records=1 the
// response also lists every attendance record, for the overall report download.

function saturdaysBetween(startDate, endDate) {
  const dates = [];
  if (startDate > endDate) return dates;
  let date = startDate;
  while (!isSaturdayDate(date)) date = shiftDate(date, 1);
  for (; date <= endDate; date = shiftDate(date, 7)) dates.push(date);
  return dates;
}

app.get("/api/analytics", requireAuth, async (req, res) => {
  if (!["admin", "facilitator"].includes(req.user.role)) {
    return res.status(403).json({ error: "Analytics are available to facilitators and admins." });
  }
  const today = sessionDateAndClock().date;
  const { semester, schoolYear, startDate, endDate, schoolYearStartDate, schoolYearEndDate } = requestedTerm(req.query, today);
  const reportThrough = endDate < today ? endDate : today;
  const facilitator = req.user.role === "facilitator";
  const scope = facilitator ? "users.section_id = ?" : "1 = 1";
  const scopeParameters = facilitator ? [req.user.sectionId || -1] : [];

  const students = await db.prepare(`
    SELECT users.id, users.full_name, users.username, users.student_number, users.program, users.category, users.course, users.year_level,
           users.last_name, users.first_name, users.middle_name, users.name_suffix,
           users.section_id, sections.name AS section_name, users.created_at
    FROM users LEFT JOIN sections ON sections.id = users.section_id
    WHERE users.role = 'student' AND ${scope}
    ORDER BY LOWER(sections.name), LOWER(users.full_name)
  `).all(...scopeParameters);
  const records = await db.prepare(`
    SELECT attendance.user_id, attendance.session_date, attendance.status, attendance.check_in, attendance.check_out,
           attendance.voided_at
    FROM attendance JOIN users ON users.id = attendance.user_id
    WHERE attendance.semester = ? AND attendance.session_date <= ? AND attendance.session_date >= ?
      AND attendance.session_date <= ? AND users.role = 'student' AND ${scope}
    ORDER BY attendance.session_date
  `).all(semester, today, schoolYearStartDate, schoolYearEndDate, ...scopeParameters);

  const enrolledDate = (student) => new Intl.DateTimeFormat("en-CA", { timeZone })
    .format(new Date(`${String(student.created_at).replace(" ", "T")}Z`));
  const calendar = await loadSessionCalendar();
  const counted = new Map();
  for (const record of records) {
    if (record.voided_at || !["present", "late"].includes(record.status) || !isSaturdayDate(record.session_date)) continue;
    if (calendar.isNoSession(record.session_date)) continue;
    if (record.session_date < startDate || record.session_date > endDate) continue;
    counted.set(`${record.user_id}|${record.session_date}`, record.status);
  }

  // Saturdays so far this semester, leaving out Saturdays without a session. Today's Saturday is
  // still in progress, so nobody is absent yet.
  const sessions = saturdaysBetween(startDate, reportThrough).filter((date) => !calendar.isNoSession(date)).map((date) => {
    const enrolled = students.filter((student) => enrolledDate(student) <= date);
    const present = enrolled.filter((student) => counted.get(`${student.id}|${date}`) === "present").length;
    const late = enrolled.filter((student) => counted.get(`${student.id}|${date}`) === "late").length;
    const inProgress = date === today;
    return { date, enrolled: enrolled.length, present, late, absent: inProgress ? null : enrolled.length - present - late, inProgress };
  });

  const studentRows = students.map((student) => {
    const since = enrolledDate(student);
    let present = 0;
    let late = 0;
    let missed = 0;
    let sessionsCounted = 0;
    for (const session of sessions) {
      if (since > session.date) continue;
      const status = counted.get(`${student.id}|${session.date}`);
      if (session.inProgress && !status) continue;
      sessionsCounted += 1;
      if (status === "present") present += 1;
      else if (status === "late") late += 1;
      else missed += 1;
    }
    const absences = missed + Math.floor(late / 3);
    return {
      id: student.id,
      full_name: student.full_name,
      last_name: student.last_name,
      first_name: student.first_name,
      middle_name: student.middle_name,
      name_suffix: student.name_suffix,
      username: student.username,
      student_number: student.student_number,
      program: student.program || "CWTS",
      category: student.category || "",
      course: student.course,
      year_level: student.year_level,
      section_name: student.section_name,
      enrolled: since,
      sessions: sessionsCounted,
      present,
      late,
      absent: missed,
      absences,
      rate: sessionsCounted ? Math.round(((present + late) / sessionsCounted) * 1000) / 10 : null,
      standing: absences >= 3 ? "dropped" : absences >= 1 ? "at risk" : "good"
    };
  });

  const rateOf = (rows) => {
    const sessionsCounted = rows.reduce((total, row) => total + row.sessions, 0);
    const attended = rows.reduce((total, row) => total + row.present + row.late, 0);
    return sessionsCounted ? Math.round((attended / sessionsCounted) * 1000) / 10 : null;
  };
  const groupBy = (key) => {
    const groups = new Map();
    for (const row of studentRows) {
      const name = row[key] || (key === "section_name" ? "No section" : "—");
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(row);
    }
    return [...groups.entries()].map(([name, rows]) => ({
      name,
      students: rows.length,
      programCounts: Object.fromEntries([...new Set(rows.map((row) => row.program))].map((code) =>
        [code, rows.filter((row) => row.program === code).length])),
      cwts: rows.filter((row) => row.program === "CWTS").length,
      lts: rows.filter((row) => row.program === "LTS").length,
      rotc: rows.filter((row) => row.program === "ROTC").length,
      present: rows.reduce((total, row) => total + row.present, 0),
      late: rows.reduce((total, row) => total + row.late, 0),
      absent: rows.reduce((total, row) => total + row.absent, 0),
      rate: rateOf(rows),
      atRisk: rows.filter((row) => row.standing === "at risk").length,
      dropped: rows.filter((row) => row.standing === "dropped").length
    }));
  };

  const assignments = await db.prepare(`
    SELECT assignments.id, assignments.title, assignments.due_date, assignments.section_id, sections.name AS section_name,
           assignments.archived_at,
           (SELECT COUNT(*) FROM submissions JOIN users ON users.id = submissions.user_id
             WHERE submissions.assignment_id = assignments.id AND users.role = 'student' AND ${scope}) AS submitted
    FROM assignments LEFT JOIN sections ON sections.id = assignments.section_id
    WHERE ${facilitator ? "(assignments.section_id IS NULL OR assignments.section_id = ?)" : "1 = 1"}
    ORDER BY assignments.created_at DESC
  `).all(...scopeParameters, ...scopeParameters);
  const assignmentRows = assignments.map((assignment) => {
    const expected = studentRows.filter((row) => !assignment.section_id || students.find((student) => student.id === row.id)?.section_id === assignment.section_id).length;
    return {
      title: assignment.title,
      section_name: assignment.section_name || "All sections",
      due_date: assignment.due_date,
      archived: Boolean(assignment.archived_at),
      submitted: Number(assignment.submitted),
      expected,
      rate: expected ? Math.round((Number(assignment.submitted) / expected) * 1000) / 10 : null
    };
  });

  const completed = sessions.filter((session) => !session.inProgress);
  const response = {
    semester,
    schoolYear,
    schoolYearLabel: schoolYearLabel(schoolYear),
    startDate,
    endDate,
    asOf: reportThrough,
    scope: facilitator ? req.user.sectionName || "Your section" : "All sections",
    totals: {
      students: studentRows.length,
      cwts: studentRows.filter((row) => row.program === "CWTS").length,
      lts: studentRows.filter((row) => row.program === "LTS").length,
      rotc: studentRows.filter((row) => row.program === "ROTC").length,
      categories: Object.fromEntries(studentCategories.map((item) => [item.name, studentRows.filter((row) => row.category === item.name).length])),
      sessions: completed.length,
      rate: rateOf(studentRows),
      good: studentRows.filter((row) => row.standing === "good").length,
      atRisk: studentRows.filter((row) => row.standing === "at risk").length,
      dropped: studentRows.filter((row) => row.standing === "dropped").length,
      assignments: assignmentRows.length,
      submissionRate: (() => {
        const expected = assignmentRows.reduce((total, row) => total + row.expected, 0);
        return expected ? Math.round((assignmentRows.reduce((total, row) => total + row.submitted, 0) / expected) * 1000) / 10 : null;
      })()
    },
    sessions,
    sections: groupBy("section_name").sort((a, b) => a.name.localeCompare(b.name)),
    programs: groupBy("program").sort((a, b) => a.name.localeCompare(b.name)),
    students: studentRows,
    assignments: assignmentRows
  };
  if (req.query.records === "1") {
    const byId = new Map(studentRows.map((row) => [row.id, row]));
    response.records = records.filter((record) => byId.has(record.user_id)).map((record) => {
      const student = byId.get(record.user_id);
      return {
        date: record.session_date,
        full_name: student.full_name,
        last_name: student.last_name,
        first_name: student.first_name,
        middle_name: student.middle_name,
        name_suffix: student.name_suffix,
        username: student.username,
        program: student.program,
        category: student.category,
        section_name: student.section_name,
        check_in: record.check_in,
        check_out: record.check_out,
        status: record.voided_at ? "voided" : record.status
      };
    });
    await writeAudit(req.user, "Exported the overall report", `S.Y. ${schoolYearLabel(schoolYear)} · Semester ${semester} · ${response.scope}`);
  }
  res.json(response);
});

// ---------- User management (admin) ----------
async function findManagedUser(req, res) {
  const user = await db.prepare("SELECT * FROM users WHERE id = ?").get(Number(req.params.id));
  if (!user) res.status(404).json({ error: "Account not found." });
  return user;
}

async function adminCount() {
  return (await db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get()).count;
}

app.patch("/api/users/:id", requireAdmin, async (req, res) => {
  const user = await findManagedUser(req, res);
  if (!user) return;
  const body = req.body || {};
  // The name can be sent as parts (last, first, middle, suffix) or, from older pages, as one full name.
  const partsGiven = typeof body.lastName === "string" || typeof body.firstName === "string";
  if (partsGiven && !validNameParts(body)) return res.status(400).json({ error: "Enter a last name and first name. Middle name and suffix are optional." });
  const nameParts = partsGiven ? namePartValues(body)
    : typeof body.fullName === "string" ? [null, null, null, null]
      : [user.last_name, user.first_name, user.middle_name, user.name_suffix];
  const fullName = partsGiven ? fullNameFromParts(body).replace(/\s+/g, " ")
    : typeof body.fullName === "string" ? body.fullName.trim().replace(/\s+/g, " ") : user.full_name;
  const username = typeof body.email === "string" ? normalizeInstitutionalEmail(body.email) : user.username;
  const role = body.role === undefined ? user.role : body.role;
  const category = role !== "student" ? "" : body.category === undefined ? user.category || "" : normalizeCategory(body.category);
  if (category === null) return res.status(400).json({ error: categoryRule });
  const resolvedProgram = programWithCategory(body.program === undefined || body.program === "" ? "" : body.program, category, user.program || "CWTS");
  if (role === "student" && resolvedProgram.error) return res.status(400).json({ error: resolvedProgram.error });
  const program = resolvedProgram.program || user.program || "CWTS";
  const sectionValue = body.sectionId === undefined ? user.section_id : body.sectionId === "" || body.sectionId === null ? null : Number(body.sectionId);
  if (!validName(fullName)) return res.status(400).json({ error: "Enter a name of 2–100 characters." });
  if (username !== user.username && !validInstitutionalEmail(username)) {
    return res.status(400).json({ error: "Enter a valid email." });
  }
  if (!["student", "facilitator", "admin"].includes(role)) return res.status(400).json({ error: "Choose student, facilitator, or admin." });
  if (role === "student" && !await validProgram(program)) return res.status(400).json({ error: programRule });
  if (user.id === req.user.id && role !== user.role) {
    return res.status(409).json({ error: "You cannot change your own role. Ask another admin to do it." });
  }
  if (user.role === "admin" && role !== "admin" && await adminCount() <= 1) {
    return res.status(409).json({ error: "This is the only admin account. Create another admin first." });
  }
  const sectionId = role === "admin" ? null : sectionValue;
  if (sectionId !== null && (!Number.isInteger(sectionId) || !await db.prepare("SELECT 1 FROM sections WHERE id = ?").get(sectionId))) {
    return res.status(400).json({ error: "Select a valid section." });
  }
  if (role === "student" && sectionId === null) return res.status(400).json({ error: "Select a section for this student." });
  const studentNumber = role === "student"
    ? body.studentNumber === undefined ? user.student_number : normalizeStudentNumber(body.studentNumber)
    : null;
  if (studentNumber === false) return res.status(400).json({ error: studentNumberRule });
  if (user.student_number && (studentNumber || null) !== user.student_number) {
    return res.status(409).json({ error: role === "student" ? studentNumberLocked : "This student has a saved school ID number, so the account cannot be changed to another role." });
  }
  const course = role !== "student" ? null : body.course === undefined ? user.course : normalizeCourse(body.course);
  if (course === false) return res.status(400).json({ error: courseRule });
  const yearLevel = role !== "student" ? null : body.yearLevel === undefined ? user.year_level : normalizeYearLevel(body.yearLevel);
  if (yearLevel === false) return res.status(400).json({ error: yearLevelRule });
  if (await db.prepare("SELECT 1 FROM users WHERE LOWER(username) = LOWER(?) AND id <> ?").get(username, user.id)) {
    return res.status(409).json({ error: "That email is already in use." });
  }
  if (studentNumber && await db.prepare("SELECT 1 FROM users WHERE student_number = ? AND id <> ?").get(studentNumber, user.id)) {
    return res.status(409).json({ error: "That school ID number is already used by another student." });
  }
  try {
    const staffingChange = role === "facilitator" || user.role === "facilitator";
    await (staffingChange ? changeStaff : db.transaction)(async () => {
      await verifyStaffRecord(user);
      const slot = staffingChange ? await checkStaffing(user, role === "facilitator" ? sectionId : null, body.facilitatorSlot) : null;
      // Scanner access belongs to a student in one section, and is granted by that section's facilitator.
      if (user.role === "student" && (role !== "student" || sectionId !== user.section_id)) {
        await db.prepare("DELETE FROM scanner_permissions WHERE student_user_id = ?").run(user.id);
      }
      if (user.role === "facilitator" && (role !== "facilitator" || sectionId !== user.section_id)) {
        await db.prepare("DELETE FROM scanner_permissions WHERE granted_by_user_id = ?").run(user.id);
      }
      await db.prepare(`
        UPDATE users SET full_name = ?, username = ?, role = ?, program = ?, section_id = ?, facilitator_slot = ?, student_number = ?,
               last_name = ?, first_name = ?, middle_name = ?, name_suffix = ?, course = ?, year_level = ?, category = ?,
               qr_token = CASE WHEN ? = 'student' AND (qr_token IS NULL OR qr_token = '') THEN ? ELSE qr_token END
        WHERE id = ?
      `).run(fullName, username, role, role === "student" ? program : "CWTS", sectionId, slot, studentNumber,
        ...nameParts, course, yearLevel, category || null,
        role, crypto.randomBytes(24).toString("base64url"), user.id);
    });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "That email or school ID number is already in use." });
    }
    throw error;
  }
  const changes = [];
  if (fullName !== user.full_name) changes.push(`name: ${user.full_name} → ${fullName}`);
  if (username !== user.username) changes.push(`email: ${user.username} → ${username}`);
  if (role !== user.role) changes.push(`role: ${user.role} → ${role}`);
  if (role === "student" && program !== user.program) changes.push(`program: ${user.program} → ${program}`);
  if (sectionId !== user.section_id) changes.push("section changed");
  if ((studentNumber || null) !== (user.student_number || null)) changes.push(`school ID: ${studentNumber || "removed"}`);
  if ((course || null) !== (user.course || null)) changes.push(`course: ${course || "removed"}`);
  if ((yearLevel || null) !== (user.year_level || null)) changes.push(`year: ${yearLevel || "removed"}`);
  if ((category || null) !== (user.category || null)) changes.push(`category: ${category || "removed"}`);
  req.audit = { details: `${fullName}${changes.length ? ` · ${changes.join("; ")}` : " · no changes"}` };
  res.json({ ok: true });
});

app.post("/api/users/:id/password", requireAdmin, async (req, res) => {
  const user = await findManagedUser(req, res);
  if (!user) return;
  if (!validPassword(req.body?.password)) return res.status(400).json({ error: "Use a password of at least 10 characters." });
  await db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(req.body.password), user.id);
  // Sign the account out everywhere, except the admin's own current session.
  if (user.id !== req.user.id) await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
  req.audit = { details: `${user.full_name} (${user.username})` };
  res.json({ ok: true });
});

app.delete("/api/users/:id", requireAdmin, async (req, res) => {
  const user = await findManagedUser(req, res);
  if (!user) return;
  if (user.id === req.user.id) return res.status(409).json({ error: "You cannot delete your own account." });
  if (user.role === "admin" && await adminCount() <= 1) {
    return res.status(409).json({ error: "This is the only admin account and cannot be deleted." });
  }
  await changeStaff(async () => {
    await verifyStaffRecord(user);
    await checkDeparture(user);
    // Keep records other people depend on: clear "reviewed by" links and hand over posted assignment files.
    await db.prepare("UPDATE attendance SET voided_by_user_id = NULL WHERE voided_by_user_id = ?").run(user.id);
    await db.prepare("UPDATE attendance_void_requests SET reviewed_by_user_id = NULL WHERE reviewed_by_user_id = ?").run(user.id);
    await db.prepare("DELETE FROM attendance_void_requests WHERE requested_by_user_id = ?").run(user.id);
    await db.prepare("DELETE FROM program_transfer_requests WHERE user_id = ?").run(user.id);
    await db.prepare("UPDATE excuse_requests SET reviewed_by_user_id = NULL WHERE reviewed_by_user_id = ?").run(user.id);
    await db.prepare(`
      UPDATE stored_files SET owner_user_id = ?
      WHERE owner_user_id = ? AND id IN (SELECT file_id FROM assignment_files)
    `).run(req.user.id, user.id);
    await db.prepare("DELETE FROM users WHERE id = ?").run(user.id);
  });
  req.audit = { details: `${user.full_name} (${user.username}) · ${user.role}` };
  res.json({ ok: true });
});

function isValidDateString(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function addCalendarMonths(dateString, months) {
  const date = new Date(`${dateString}T12:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

function shiftDate(dateString, days) {
  const date = new Date(`${dateString}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// School years start on the same month and day every year (firstSemesterStartDate, June 22): the
// 1st semester runs six months from then and the 2nd semester the six months after. A school year is
// named by the year it starts in: 2026 is S.Y. 2026–2027.
function schoolYearStart(year) {
  return `${year}${firstSemesterStartDate.slice(4)}`;
}

function schoolYearOf(date) {
  const year = Number(date.slice(0, 4));
  return date >= schoolYearStart(year) ? year : year - 1;
}

function schoolYearLabel(year) {
  return `${year}–${year + 1}`;
}

function semesterRange(semester, year = schoolYearOf(sessionDateAndClock().date)) {
  const startDate = semester === 1 ? schoolYearStart(year) : addCalendarMonths(schoolYearStart(year), 6);
  return { startDate, endDate: shiftDate(addCalendarMonths(startDate, 6), -1) };
}

function getSemesterNumberForDate(date) {
  return date >= semesterRange(2, schoolYearOf(date)).startDate ? 2 : 1;
}

// The school year and semester a report asks for (?schoolYear=2026&semester=2). Without them it is
// the current school year and, for the current school year, the current semester.
function requestedTerm(query, date = sessionDateAndClock().date) {
  const asked = Number(query.schoolYear);
  const schoolYear = Number.isInteger(asked) && asked >= 2000 && asked <= 2100 ? asked : schoolYearOf(date);
  const semester = query.semester === "2" ? 2 : query.semester === "1" ? 1
    : schoolYear === schoolYearOf(date) ? getSemesterNumberForDate(date) : 1;
  const { startDate, endDate } = semesterRange(semester, schoolYear);
  return {
    semester, schoolYear, startDate, endDate,
    schoolYearStartDate: schoolYearStart(schoolYear),
    schoolYearEndDate: shiftDate(schoolYearStart(schoolYear + 1), -1)
  };
}

// School years to offer in the pickers, newest first: the year after the current one (for planning),
// the current one, and the past school years: at least the last five, and every older school year
// that has attendance.
const pastSchoolYearsShown = 5;
async function schoolYearChoices() {
  const first = (await db.prepare("SELECT MIN(session_date) AS first FROM attendance").get())?.first;
  const current = schoolYearOf(sessionDateAndClock().date);
  const start = Math.min(first && isValidDateString(first) ? schoolYearOf(first) : current, current - pastSchoolYearsShown);
  return Array.from({ length: current + 2 - start }, (_, index) => current + 1 - index);
}

function isSaturdayDate(value) {
  const date = new Date(`${value}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(date) === "Sat";
}

function isValidTimeString(value) {
  return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

async function getSessionSchedule(date, program = "CWTS") {
  const saved = await db.prepare(`
    SELECT check_in_start, on_time_until, check_out_start, check_out_end
    FROM session_schedules WHERE session_date = ? AND program = ?
  `).get(date, program);
  return {
    date,
    configured: Boolean(saved),
    checkInStart: saved?.check_in_start || defaultSessionSchedule.checkInStart,
    onTimeUntil: saved?.on_time_until || defaultSessionSchedule.onTimeUntil,
    checkOutStart: saved?.check_out_start || defaultSessionSchedule.checkOutStart,
    checkOutEnd: saved?.check_out_end || defaultSessionSchedule.checkOutEnd
  };
}

// Saturdays without a session: Philippine holidays (see session-calendar.js) and Saturdays an
// admin marks, minus holidays an admin chose to hold a session on anyway.
async function loadSessionCalendar() {
  const overrides = new Map((await db.prepare("SELECT session_date, kind, reason FROM session_calendar").all())
    .map((row) => [row.session_date, row]));
  const info = (date) => {
    if (!isSaturdayDate(date)) return null;
    const holiday = holidayName(date);
    const override = overrides.get(date);
    if (override?.kind === "session") return null;
    if (override?.kind === "no_session") return { reason: override.reason || holiday || "No session", source: "admin", holiday };
    return holiday ? { reason: holiday, source: "holiday", holiday } : null;
  };
  return { info, isNoSession: (date) => Boolean(info(date)), overrides };
}

// ?semester=1|2 lists that semester's Saturdays; ?date=YYYY-MM-DD also describes that one day
// (and picks its semester when none is given).
app.get("/api/session-calendar", requireAuth, async (req, res) => {
  const today = sessionDateAndClock().date;
  const date = typeof req.query.date === "string" && isValidDateString(req.query.date) ? req.query.date : null;
  const { semester, schoolYear, startDate, endDate } = requestedTerm(req.query, date || today);
  const calendar = await loadSessionCalendar();
  const describe = (value) => {
    const noSession = calendar.info(value);
    const holiday = holidayName(value);
    return {
      date: value,
      saturday: isSaturdayDate(value),
      session: isSaturdayDate(value) && !noSession,
      reason: noSession?.reason || null,
      source: noSession?.source || (holiday && isSaturdayDate(value) ? "held" : null),
      holiday
    };
  };
  const day = date ? describe(date) : null;
  if (day?.session && req.user.role === "student") {
    day.program = req.user.program || "CWTS";
    day.schedule = await getSessionSchedule(date, day.program);
  }
  res.json({
    semester,
    schoolYear,
    schoolYearLabel: schoolYearLabel(schoolYear),
    startDate,
    endDate,
    today,
    ...(day ? { day } : {}),
    saturdays: saturdaysBetween(startDate, endDate).map(describe)
  });
});

// Marks a Saturday as having no session (with a reason), or as a session day again. Holidays have
// no session unless an admin holds one; any other Saturday has a session unless an admin cancels it.
app.put("/api/session-calendar", requireAdmin, async (req, res) => {
  const { date, noSession } = req.body || {};
  if (!isValidDateString(date) || !isSaturdayDate(date)) {
    return res.status(400).json({ error: "Choose a Saturday: NSTP sessions are held on Saturdays." });
  }
  if (typeof noSession !== "boolean") return res.status(400).json({ error: "Choose whether this Saturday has a session." });
  const reason = typeof req.body.reason === "string" ? req.body.reason.trim().replace(/\s+/g, " ") : "";
  if (reason.length > 120) return res.status(400).json({ error: "Keep the reason to 120 characters or fewer." });
  const holiday = holidayName(date);
  if (noSession && !reason && !holiday) return res.status(400).json({ error: "Enter a reason, for example a typhoon or a school event." });
  const keepDefault = noSession ? holiday && (!reason || reason === holiday) : !holiday;
  if (keepDefault) {
    await db.prepare("DELETE FROM session_calendar WHERE session_date = ?").run(date);
  } else {
    await db.prepare(`
      INSERT INTO session_calendar (session_date, kind, reason, updated_by_name, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(session_date) DO UPDATE SET
        kind = excluded.kind, reason = excluded.reason,
        updated_by_name = excluded.updated_by_name, updated_at = excluded.updated_at
    `).run(date, noSession ? "no_session" : "session", noSession ? reason || holiday : null, req.user.fullName, databaseTimestamp());
  }
  const info = (await loadSessionCalendar()).info(date);
  req.audit = { details: `${date}: ${info ? `no session (${info.reason})` : "session held"}` };
  res.json({ date, session: !info, reason: info?.reason || null, source: info?.source || (holiday ? "held" : null), holiday });
});

function formatTimeLabel(value) {
  const [hours, minutes] = value.split(":").map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

app.get("/api/session-schedule", requireAuth, async (req, res) => {
  const date = typeof req.query.date === "string" ? req.query.date : "";
  const program = typeof req.query.program === "string" ? req.query.program : "CWTS";
  if (!isValidDateString(date)) return res.status(400).json({ error: "Choose a valid attendance date." });
  if (!await validProgram(program)) return res.status(400).json({ error: programRule });
  res.json(await getSessionSchedule(date, program));
});

app.put("/api/session-schedule", requireAdmin, async (req, res) => {
  const { date, checkInStart, onTimeUntil, checkOutStart, checkOutEnd } = req.body || {};
  const program = req.body?.program || "CWTS";
  if (!isValidDateString(date)) return res.status(400).json({ error: "Choose a valid attendance date." });
  if (!await validProgram(program)) return res.status(400).json({ error: programRule });
  if (![checkInStart, onTimeUntil, checkOutStart, checkOutEnd].every(isValidTimeString)) {
    return res.status(400).json({ error: "Enter all session times in a valid 24-hour time format." });
  }
  if (checkInStart > onTimeUntil || onTimeUntil >= checkOutStart || checkOutStart > checkOutEnd) {
    return res.status(400).json({ error: "Times must be ordered: check-in opens, on-time cutoff, check-out opens, then check-out closes." });
  }
  await db.prepare(`
    INSERT INTO session_schedules
      (session_date, program, check_in_start, on_time_until, check_out_start, check_out_end)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_date, program) DO UPDATE SET
      check_in_start = excluded.check_in_start,
      on_time_until = excluded.on_time_until,
      check_out_start = excluded.check_out_start,
      check_out_end = excluded.check_out_end
  `).run(date, program, checkInStart, onTimeUntil, checkOutStart, checkOutEnd);
  res.json({ ok: true, ...await getSessionSchedule(date, program) });
});

// Calendar exports include weekday scans even though only scheduled Saturdays count
// toward semester standing. Send the roster once instead of duplicating it for each day.
app.get("/api/attendance/export", requireAuth, async (req, res) => {
  if (!["admin", "facilitator"].includes(req.user.role)) {
    return res.status(403).json({ error: "Only staff may export attendance reports." });
  }
  const { start, end } = req.query;
  if (!isValidDateString(start) || !isValidDateString(end) || start > end ||
      start < "2000-01-01" || end > "2100-12-31" || end > shiftDate(start, 365)) {
    return res.status(400).json({ error: "Select a valid date range of up to 366 days." });
  }
  const facilitator = req.user.role === "facilitator";
  const scope = facilitator ? " AND u.section_id = ?" : "";
  const params = facilitator ? [req.user.sectionId || -1] : [];
  const students = await db.prepare(`
    SELECT u.id, u.full_name, u.student_number, u.program, u.created_at, s.name AS section_name
    FROM users u LEFT JOIN sections s ON s.id = u.section_id
    WHERE u.role = 'student'${scope} ORDER BY LOWER(s.name), LOWER(u.full_name)
  `).all(...params);
  const records = await db.prepare(`
    SELECT a.user_id, a.session_date, a.check_in, a.check_out,
      CASE WHEN a.voided_at IS NOT NULL THEN 'voided' ELSE a.status END AS status
    FROM attendance a JOIN users u ON u.id = a.user_id
    WHERE a.session_date BETWEEN ? AND ? AND u.role = 'student'${scope}
    ORDER BY a.session_date, LOWER(u.full_name)
  `).all(start, end, ...params);
  const today = sessionDateAndClock().date;
  const calendar = await loadSessionCalendar();
  const sessions = saturdaysBetween(start, end < today ? end : today).filter((date) => !calendar.isNoSession(date));
  const section = facilitator ? req.user.sectionName || "Assigned section" : "All sections";
  await writeAudit(req.user, "Exported attendance by date", `${start} to ${end} · ${section}`);
  res.json({ start, end, today, section, sessions, records,
    students: students.map(({ created_at, ...row }) => ({ ...row, enrolled: localDateOf(created_at) })) });
});

app.get("/api/attendance", requireAuth, async (req, res) => {
  const requestedDate = typeof req.query.date === "string" ? req.query.date : sessionDateAndClock().date;
  if (!isValidDateString(requestedDate)) return res.status(400).json({ error: "Invalid session date." });
  let visibilityFilter = "1 = 1";
  let visibilityParameters = [];
  if (req.user.role === "student") {
    visibilityFilter = "users.id = ?";
    visibilityParameters = [req.user.id];
  } else if (req.user.role === "facilitator") {
    visibilityFilter = "users.section_id = ?";
    visibilityParameters = [req.user.sectionId || -1];
  }
  const rows = await db.prepare(`
    SELECT users.id AS user_id, users.full_name, users.username, users.program, sections.name AS section_name,
           users.created_at, attendance.check_in, attendance.check_out, attendance.status,
           attendance.semester, attendance.voided_at,
           latest_void_request.id AS void_request_id,
           latest_void_request.status AS void_request_status
    FROM users LEFT JOIN sections ON sections.id = users.section_id
    LEFT JOIN attendance ON attendance.user_id = users.id AND attendance.session_date = ?
    LEFT JOIN attendance_void_requests AS latest_void_request
      ON latest_void_request.id = (
        SELECT id FROM attendance_void_requests
        WHERE attendance_id = attendance.id
        ORDER BY id DESC LIMIT 1
      )
    WHERE users.role = 'student' AND ${visibilityFilter}
    ORDER BY LOWER(sections.name), LOWER(users.full_name)
  `).all(requestedDate, ...visibilityParameters);
  const currentSession = sessionDateAndClock();
  const today = currentSession.date;
  const programs = await listPrograms();
  const schedules = Object.fromEntries(await Promise.all(programs.map(async ({ code }) =>
    [code, await getSessionSchedule(requestedDate, code)])));
  const schedule = schedules.CWTS;
  const calendar = await loadSessionCalendar();
  const noSession = calendar.info(requestedDate);
  const canVoidSection = requestedDate <= today && (
    req.user.role === "admin" ||
    req.user.role === "facilitator"
  );
  const voidRequestScope = req.user.role === "facilitator" ? "users.section_id = ?" : "1 = 1";
  const voidRequestParameters = req.user.role === "facilitator" ? [req.user.sectionId || -1] : [];
  const voidRequests = ["admin", "facilitator"].includes(req.user.role)
    ? await db.prepare(`
      SELECT requests.id, requests.requested_at, attendance.session_date, attendance.status,
             attendance.check_in, attendance.check_out, users.id AS user_id,
             users.full_name, users.username, sections.name AS section_name,
             requesters.full_name AS requested_by_name, requesters.username AS requested_by_username
      FROM attendance_void_requests AS requests
      JOIN attendance ON attendance.id = requests.attendance_id
      JOIN users ON users.id = attendance.user_id
      JOIN users AS requesters ON requesters.id = requests.requested_by_user_id
      LEFT JOIN sections ON sections.id = users.section_id
      WHERE requests.status = 'pending' AND attendance.voided_at IS NULL
        AND ${voidRequestScope}
      ORDER BY requests.requested_at, LOWER(users.full_name)
    `).all(...voidRequestParameters)
    : [];
  const sectionAttendance = req.user.role === "student" && await hasScannerPermission(req.user.id, req.user.sectionId)
    ? (await db.prepare(`
      SELECT users.id AS user_id, users.full_name, users.username, users.program, sections.name AS section_name,
             attendance.check_in, attendance.check_out, attendance.status, attendance.semester,
             latest_void_request.status AS void_request_status
      FROM attendance JOIN users ON users.id = attendance.user_id
      LEFT JOIN sections ON sections.id = users.section_id
      LEFT JOIN attendance_void_requests AS latest_void_request
        ON latest_void_request.id = (
          SELECT id FROM attendance_void_requests
          WHERE attendance_id = attendance.id
          ORDER BY id DESC LIMIT 1
        )
      WHERE attendance.session_date = ? AND attendance.voided_at IS NULL
        AND attendance.status IN ('present', 'late')
        AND users.role = 'student' AND users.section_id = ?
      ORDER BY LOWER(users.full_name)
    `).all(requestedDate, req.user.sectionId)).map((row) => ({ ...row, attendance: row.status, can_void: false }))
    : [];
  const pastRecords = await db.prepare(`
    SELECT user_id, session_date, status FROM attendance
    WHERE session_date <= ? AND status IN ('present', 'late') AND voided_at IS NULL
  `).all(requestedDate);
  const recordsByUser = new Map();
  for (const record of pastRecords) {
    if (!recordsByUser.has(record.user_id)) recordsByUser.set(record.user_id, []);
    recordsByUser.get(record.user_id).push(record);
  }
  res.json({
    date: requestedDate,
    canVoidSection,
    canRequestVoid: req.user.role === "student",
    voidRequests,
    sectionAttendance,
    schedule,
    schedules,
    saturday: isSaturdayDate(requestedDate),
    noSession,
    students: rows.map((row) => {
      const history = recordsByUser.get(row.user_id) || [];
      const enrolledDate = new Intl.DateTimeFormat("en-CA", { timeZone })
        .format(new Date(`${row.created_at.replace(" ", "T")}Z`));
      const standing = calculateStanding(enrolledDate, requestedDate, today, history, calendar.isNoSession);
      const timedOut = Boolean(row.check_in && !row.check_out && !row.voided_at &&
        (requestedDate < today ||
          (requestedDate === today && currentSession.clock > `${(schedules[row.program] || schedule).checkOutEnd}:59`)));
      const attendance = enrolledDate > requestedDate
        ? "not enrolled"
        : row.voided_at ? "voided" : timedOut ? "time out" : row.status ||
          (noSession ? "no session" : requestedDate < today ? isSaturdayDate(requestedDate) ? "absent" : "not scheduled" : "not yet");
      return {
        user_id: row.user_id,
        full_name: row.full_name,
        username: row.username,
        program: row.program,
        section_name: row.section_name,
        semester: row.semester,
        check_in: row.check_in,
        check_out: row.check_out,
        void_request_id: row.void_request_id,
        void_request_status: row.void_request_status,
        attendanceMark: row.voided_at ? null : row.status,
        attendance,
        can_void: Boolean(canVoidSection && row.status && !row.voided_at),
        lates: standing.lates,
        absences: standing.absences,
        dropped: standing.dropped
      };
    })
  });
});

app.get("/api/attendance/semester", requireAuth, async (req, res) => {
  if (req.query.semester !== undefined && !["1", "2"].includes(req.query.semester)) return res.status(400).json({ error: "Choose semester 1 or 2." });
  const today = sessionDateAndClock().date;
  const term = requestedTerm({ semester: req.query.semester || "1", schoolYear: req.query.schoolYear }, today);
  const { startDate, endDate, schoolYear, schoolYearStartDate, schoolYearEndDate } = term;
  const semesterNumber = term.semester;
  const reportThrough = endDate < today ? endDate : today;
  const currentSessionIsSaturday = today >= startDate && today <= endDate && isSaturdayDate(today);
  const completedThrough = currentSessionIsSaturday ? shiftDate(today, -1) : reportThrough;
  const calendar = await loadSessionCalendar();
  const noSessionDates = saturdaysBetween(startDate, endDate).map((date) => ({ date, ...calendar.info(date) })).filter((item) => item.reason);

  let visibilityFilter = "1 = 1";
  let visibilityParameters = [];
  if (req.user.role === "student") {
    visibilityFilter = "users.id = ?";
    visibilityParameters = [req.user.id];
  } else if (req.user.role === "facilitator") {
    visibilityFilter = "users.section_id = ?";
    visibilityParameters = [req.user.sectionId || -1];
  }
  const students = await db.prepare(`
    SELECT users.id AS user_id, users.full_name, users.username, users.section_id,
           sections.name AS section_name, users.created_at
    FROM users LEFT JOIN sections ON sections.id = users.section_id
    WHERE users.role = 'student' AND ${visibilityFilter}
    ORDER BY LOWER(sections.name), LOWER(users.full_name)
  `).all(...visibilityParameters);
  const records = (await db.prepare(`
    SELECT attendance.user_id, attendance.session_date, attendance.status, users.section_id
    FROM attendance JOIN users ON users.id = attendance.user_id
    WHERE attendance.semester = ? AND attendance.session_date <= ?
      AND attendance.session_date >= ? AND attendance.session_date <= ?
      AND attendance.voided_at IS NULL AND attendance.status IN ('present', 'late')
      AND users.role = 'student' AND ${visibilityFilter}
    ORDER BY attendance.session_date
  `).all(semesterNumber, today, schoolYearStartDate, schoolYearEndDate, ...visibilityParameters)).filter((record) => isSaturdayDate(record.session_date) && !calendar.isNoSession(record.session_date));
  const recordsByUser = new Map();
  for (const record of records) {
    if (!recordsByUser.has(record.user_id)) recordsByUser.set(record.user_id, []);
    recordsByUser.get(record.user_id).push(record);
  }
  const sessionVisibilityFilter = req.user.role === "admin" ? "1 = 1" : "users.section_id = ?";
  const sessionVisibilityParameters = req.user.role === "admin" ? [] : [req.user.sectionId || -1];
  const outsideTermSessionsBySection = new Map();
  for (const session of (await db.prepare(`
    SELECT DISTINCT users.section_id, attendance.session_date
    FROM attendance JOIN users ON users.id = attendance.user_id
    WHERE attendance.semester = ? AND attendance.session_date <= ?
      AND attendance.session_date >= ? AND attendance.session_date <= ?
      AND attendance.voided_at IS NULL AND attendance.check_in IS NOT NULL
      AND attendance.status IN ('present', 'late') AND users.role = 'student'
      AND ${sessionVisibilityFilter}
    ORDER BY attendance.session_date
  `).all(semesterNumber, today, schoolYearStartDate, schoolYearEndDate, ...sessionVisibilityParameters)).filter((row) =>
    isSaturdayDate(row.session_date) && !calendar.isNoSession(row.session_date) &&
    (row.session_date < startDate || row.session_date > endDate)
  )) {
    if (!outsideTermSessionsBySection.has(session.section_id)) {
      outsideTermSessionsBySection.set(session.section_id, new Set());
    }
    outsideTermSessionsBySection.get(session.section_id).add(session.session_date);
  }
  const outsideTermSessions = Array.from(outsideTermSessionsBySection.values())
    .reduce((count, dates) => count + dates.size, 0);

  res.json({
    semester: semesterNumber,
    schoolYear,
    schoolYearLabel: schoolYearLabel(schoolYear),
    startDate,
    endDate,
    asOfDate: reportThrough,
    scheduledSaturdays: sessionSaturdayCount(startDate, endDate, calendar.isNoSession),
    noSessionDates,
    outsideTermSessions,
    students: students.map((student) => {
      const enrolledDate = new Intl.DateTimeFormat("en-CA", { timeZone })
        .format(new Date(`${student.created_at.replace(" ", "T")}Z`));
      const eligibleStart = enrolledDate > startDate ? enrolledDate : startDate;
      const pastTermSessions = eligibleStart <= completedThrough ? sessionSaturdayCount(eligibleStart, completedThrough, calendar.isNoSession) : 0;
      const outsideTermDates = Array.from(outsideTermSessionsBySection.get(student.section_id) || [])
        .filter((date) => date >= enrolledDate);
      const pastOutsideTermSessions = outsideTermDates.filter((date) => date < today);
      const studentRecords = (recordsByUser.get(student.user_id) || [])
        .filter((record) => record.session_date >= startDate && record.session_date <= endDate
          ? record.session_date >= eligibleStart && record.session_date <= reportThrough
          : outsideTermDates.includes(record.session_date));
      const completedRecords = studentRecords.filter((record) =>
        record.session_date < startDate || record.session_date > endDate
          ? record.session_date < today
          : record.session_date <= completedThrough
      );
      const currentRecord = studentRecords.find((record) => record.session_date === today);
      const present = completedRecords.filter((record) => record.status === "present").length +
        (currentRecord?.status === "present" ? 1 : 0);
      const late = completedRecords.filter((record) => record.status === "late").length +
        (currentRecord?.status === "late" ? 1 : 0);
      const pastSessions = pastTermSessions + pastOutsideTermSessions.length;
      const sessionsCounted = pastSessions + (currentRecord ? 1 : 0);
      const absences = Math.max(0, pastSessions - completedRecords.length) + Math.floor(late / 3);
      return {
        user_id: student.user_id,
        full_name: student.full_name,
        username: student.username,
        section_name: student.section_name,
        sessions_counted: sessionsCounted,
        present,
        late,
        absences,
        attendance_rate: sessionsCounted ? Math.round(((present + late) / sessionsCounted) * 100) : null,
        dropped: absences >= 3
      };
    })
  });
});

app.post("/api/attendance/:studentId/void", requireAuth, async (req, res) => {
  if (!["admin", "facilitator"].includes(req.user.role)) {
    return res.status(403).json({ error: "Only a facilitator or admin can void attendance." });
  }
  const date = req.body?.date;
  if (!isValidDateString(date)) {
    return res.status(400).json({ error: "Select a valid attendance date to void." });
  }
  if (date > sessionDateAndClock().date) {
    return res.status(400).json({ error: "Future attendance cannot be voided." });
  }
  const student = await db.prepare(`
    SELECT id, full_name, section_id FROM users WHERE id = ? AND role = 'student'
  `).get(Number(req.params.studentId));
  if (!student) return res.status(404).json({ error: "Student not found." });
  if (req.user.role !== "admin" && student.section_id !== req.user.sectionId) {
    return res.status(403).json({ error: "You can void attendance only for students in your assigned section." });
  }
  const existing = await db.prepare("SELECT id, voided_at FROM attendance WHERE user_id = ? AND session_date = ?")
    .get(student.id, date);
  if (!existing || existing.voided_at) {
    return res.status(409).json({ error: `No active attendance record was found for ${student.full_name} today.` });
  }
  const now = sessionNow();
  const result = await db.transaction(async () => {
    const voidResult = await db.prepare("UPDATE attendance SET voided_at = ?, voided_by_user_id = ? WHERE id = ? AND voided_at IS NULL")
      .run(now.toISOString(), req.user.id, existing.id);
    if (voidResult.changes) {
      await db.prepare(`
        UPDATE attendance_void_requests
        SET status = 'approved', reviewed_by_user_id = ?, reviewed_at = ?
        WHERE attendance_id = ? AND status = 'pending'
      `).run(req.user.id, databaseTimestamp(now), existing.id);
    }
    return voidResult;
  });
  if (!result.changes) {
    return res.status(409).json({ error: `The attendance for ${student.full_name} was already voided.` });
  }
  res.json({ ok: true, student: student.full_name, action: "VOID", date });
});

app.post("/api/attendance/:studentId/void-request", requireAuth, async (req, res) => {
  if (req.user.role !== "student") {
    return res.status(403).json({ error: "Only students can request an attendance void." });
  }
  const studentId = Number(req.params.studentId);
  const requestingForClassmate = studentId !== req.user.id;
  if (requestingForClassmate && !await hasScannerPermission(req.user.id, req.user.sectionId)) {
    return res.status(403).json({ error: "Only an authorized student scanner can request a void for a classmate." });
  }
  const student = await db.prepare("SELECT id, section_id FROM users WHERE id = ? AND role = 'student'").get(studentId);
  if (!student) return res.status(404).json({ error: "Student not found." });
  if (requestingForClassmate && student.section_id !== req.user.sectionId) {
    return res.status(403).json({ error: "You can request a void only for students in your assigned section." });
  }
  const date = req.body?.date;
  if (!isValidDateString(date)) {
    return res.status(400).json({ error: "Select a valid attendance date to request a void." });
  }
  if (date > sessionDateAndClock().date) {
    return res.status(400).json({ error: "Future attendance cannot be requested for a void." });
  }
  const attendance = await db.prepare(`
    SELECT id, voided_at FROM attendance WHERE user_id = ? AND session_date = ?
  `).get(student.id, date);
  if (!attendance || attendance.voided_at) {
    return res.status(409).json({ error: "There is no active attendance record to request a void for." });
  }
  try {
    const result = await db.prepare(`
      INSERT INTO attendance_void_requests (attendance_id, requested_by_user_id, requested_at, status)
      VALUES (?, ?, ?, 'pending')
      RETURNING id
    `).run(attendance.id, req.user.id, databaseTimestamp());
    res.status(201).json({ id: Number(result.lastInsertRowid), status: "pending" });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "A void request for this attendance is already pending." });
    }
    throw error;
  }
});

// ---------- Program transfer requests ----------
// A student can ask to move to another program (CWTS, LTS, or ROTC) during the first two weeks after enrollment
// (the day the account was enrolled plus 14 days). After that the request form is closed. An admin, or the
// Only an admin approves or rejects the request; approval changes the student's program.
const programTransferWindowDays = 14;

function localDateOf(timestamp) {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(`${String(timestamp).replace(" ", "T")}Z`));
}

function programTransferWindow(student) {
  const enrolledDate = localDateOf(student.created_at);
  const lastDate = shiftDate(enrolledDate, programTransferWindowDays);
  const today = sessionDateAndClock().date;
  const daysLeft = Math.round((Date.parse(`${lastDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  return { enrolledDate, lastDate, today, open: today <= lastDate, daysLeft: Math.max(0, daysLeft) };
}

function programTransferRow(row) {
  return {
    id: Number(row.id),
    studentId: row.user_id === undefined ? undefined : Number(row.user_id),
    studentName: row.full_name,
    username: row.username,
    sectionName: row.section_name || "",
    category: row.category || "",
    currentProgram: row.current_program || undefined,
    fromProgram: row.from_program,
    toProgram: row.to_program,
    reason: row.reason,
    status: row.status,
    createdAt: row.created_at,
    reviewedByName: row.reviewed_by_name || "",
    reviewedAt: row.reviewed_at || "",
    reviewNote: row.review_note || "",
    remarks: row.review_note || "",
    enrolledDate: row.created_at_user ? localDateOf(row.created_at_user) : undefined
  };
}

// Supporting files attached to each transfer request.
async function withTransferFiles(rows) {
  return Promise.all(rows.map(async (row) => ({
    ...row,
    files: await getFileLinks(`
      SELECT stored_files.id, stored_files.original_name, stored_files.size_bytes
      FROM program_transfer_files JOIN stored_files ON stored_files.id = program_transfer_files.file_id
      WHERE program_transfer_files.transfer_id = ?
      ORDER BY stored_files.id
    `, row.id)
  })));
}

app.get("/api/program-transfers", requireAuth, async (req, res) => {
  if (req.user.role === "student") {
    const student = await db.prepare("SELECT id, program, category, created_at FROM users WHERE id = ?").get(req.user.id);
    const requests = await db.prepare(`
      SELECT * FROM program_transfer_requests WHERE user_id = ? ORDER BY created_at DESC, id DESC
    `).all(req.user.id);
    return res.json({
      program: student.program || "CWTS",
      category: student.category || "",
      windowDays: programTransferWindowDays,
      ...programTransferWindow(student),
      requests: await withTransferFiles(requests.map(programTransferRow))
    });
  }
  if (req.user.role !== "admin") return res.status(403).json({ error: "Only an admin can review program transfer requests." });
  const requests = await db.prepare(`
    SELECT requests.*, users.full_name, users.username, users.category, users.program AS current_program,
           users.created_at AS created_at_user, sections.name AS section_name
    FROM program_transfer_requests AS requests
    JOIN users ON users.id = requests.user_id
    LEFT JOIN sections ON sections.id = users.section_id
    ORDER BY CASE requests.status WHEN 'pending' THEN 0 ELSE 1 END, requests.created_at DESC, requests.id DESC
  `).all();
  res.json({ requests: await withTransferFiles(requests.map(programTransferRow)) });
});

app.post("/api/program-transfers", requireAuth, upload.array("files", maxAttachments), async (req, res) => {
  if (req.user.role !== "student") return res.status(403).json({ error: "Only students can request a program transfer." });
  const student = await db.prepare("SELECT id, full_name, program, category, created_at FROM users WHERE id = ?").get(req.user.id);
  const window = programTransferWindow(student);
  if (!window.open) {
    return res.status(409).json({ error: `Program transfers can only be requested within ${programTransferWindowDays} days of enrollment. The last day was ${new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }).format(new Date(`${window.lastDate}T12:00:00Z`))}.` });
  }
  const toProgram = normalizeProgramName(req.body?.toProgram, await listPrograms());
  if (!toProgram) return res.status(400).json({ error: programRule });
  const fromProgram = student.program || "CWTS";
  if (toProgram === fromProgram) return res.status(400).json({ error: `You are already in ${fromProgram}. Choose a different program.` });
  const reason = typeof req.body?.reason === "string" ? req.body.reason.replace(/\s+/g, " ").trim() : "";
  if (reason.length < 5) return res.status(400).json({ error: "Give a short reason for the transfer (at least 5 characters)." });
  if (reason.length > 500) return res.status(400).json({ error: "Keep the reason under 500 characters." });
  if (await db.prepare("SELECT id FROM program_transfer_requests WHERE user_id = ? AND status = 'pending'").get(student.id)) {
    return res.status(409).json({ error: "You already have a pending transfer request. Cancel it first to make a new one." });
  }
  validateAttachments(req.files);
  try {
    const result = await db.prepare(`
      INSERT INTO program_transfer_requests (user_id, from_program, to_program, reason, status, created_at)
      VALUES (?, ?, ?, ?, 'pending', ?) RETURNING id
    `).run(student.id, fromProgram, toProgram, reason, databaseTimestamp());
    const transferId = Number(result.lastInsertRowid);
    const fileIds = await saveUploadedFiles(req.files, student.id);
    await linkUploadedFiles("INSERT INTO program_transfer_files (transfer_id, file_id) VALUES (?, ?)", transferId, fileIds);
    req.audit = { details: `${student.full_name}: ${fromProgram} → ${toProgram}${fileIds.length ? ` (${fileIds.length} attachment${fileIds.length === 1 ? "" : "s"})` : ""}` };
    res.status(201).json({ ok: true, id: transferId, fromProgram, toProgram, files: fileIds.length });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") return res.status(409).json({ error: "You already have a pending transfer request." });
    throw error;
  }
});

app.post("/api/program-transfers/:id/cancel", requireAuth, async (req, res) => {
  const request = await db.prepare("SELECT id, user_id, status, from_program, to_program FROM program_transfer_requests WHERE id = ?").get(Number(req.params.id));
  if (!request || request.user_id !== req.user.id) return res.status(404).json({ error: "Transfer request not found." });
  if (request.status !== "pending") return res.status(409).json({ error: "Only a pending request can be cancelled." });
  await db.prepare("UPDATE program_transfer_requests SET status = 'cancelled', reviewed_at = ? WHERE id = ? AND status = 'pending'")
    .run(databaseTimestamp(), request.id);
  req.audit = { details: `${request.from_program} → ${request.to_program}` };
  res.json({ ok: true });
});

app.patch("/api/program-transfers/:id", requireAuth, async (req, res) => {
  if (req.user.role !== "admin") return res.status(403).json({ error: "Only an admin can review program transfer requests." });
  const status = req.body?.status;
  if (!["approved", "rejected"].includes(status)) return res.status(400).json({ error: "Choose approve or reject." });
  const remarks = req.body?.remarks ?? req.body?.note;
  const note = typeof remarks === "string" ? remarks.replace(/\s+/g, " ").trim() : "";
  if (note.length > 300) return res.status(400).json({ error: "Keep remarks within 300 characters." });
  const request = await db.prepare(`
    SELECT requests.*, users.full_name, users.section_id, users.category, users.program AS current_program
    FROM program_transfer_requests AS requests JOIN users ON users.id = requests.user_id
    WHERE requests.id = ?
  `).get(Number(req.params.id));
  if (!request) return res.status(404).json({ error: "Transfer request not found." });
  if (request.status !== "pending") return res.status(409).json({ error: "This transfer request has already been reviewed." });
  // A category the new program does not allow (for example Sports when moving to LTS) is cleared.
  const allowed = categoryPrograms(request.category);
  const clearCategory = status === "approved" && Boolean(request.category) && Boolean(allowed) && !allowed.includes(request.to_program);
  const reviewed = await db.transaction(async () => {
    const update = await db.prepare(`
      UPDATE program_transfer_requests
      SET status = ?, reviewed_by_user_id = ?, reviewed_by_name = ?, reviewed_at = ?, review_note = ?
      WHERE id = ? AND status = 'pending'
    `).run(status, req.user.id, req.user.fullName, databaseTimestamp(), note || null, request.id);
    if (!update.changes) return update;
    if (status === "approved") {
      await db.prepare(`UPDATE users SET program = ?${clearCategory ? ", category = NULL" : ""} WHERE id = ?`).run(request.to_program, request.user_id);
    }
    return update;
  });
  if (!reviewed.changes) return res.status(409).json({ error: "This transfer request has already been reviewed." });
  req.audit = { details: `${request.full_name}: ${request.from_program} → ${request.to_program} ${status}${clearCategory ? ` (category ${request.category} cleared)` : ""}` };
  res.json({ ok: true, status, student: request.full_name, program: status === "approved" ? request.to_program : request.current_program, categoryCleared: clearCategory ? request.category : "" });
});

app.patch("/api/attendance/void-requests/:requestId", requireAuth, async (req, res) => {
  if (!["admin", "facilitator"].includes(req.user.role)) {
    return res.status(403).json({ error: "Only a facilitator or admin can review attendance void requests." });
  }
  const status = req.body?.status;
  if (!["approved", "rejected"].includes(status)) {
    return res.status(400).json({ error: "Choose approved or rejected." });
  }
  const voidRequest = await db.prepare(`
    SELECT requests.id, requests.status, attendance.id AS attendance_id,
           attendance.voided_at, users.full_name, users.section_id
    FROM attendance_void_requests AS requests
    JOIN attendance ON attendance.id = requests.attendance_id
    JOIN users ON users.id = attendance.user_id
    WHERE requests.id = ?
  `).get(Number(req.params.requestId));
  if (!voidRequest) return res.status(404).json({ error: "Attendance void request not found." });
  if (req.user.role === "facilitator" && voidRequest.section_id !== req.user.sectionId) {
    return res.status(403).json({ error: "You can review void requests only for students in your assigned section." });
  }
  if (voidRequest.status !== "pending") {
    return res.status(409).json({ error: "This attendance void request has already been reviewed." });
  }
  if (voidRequest.voided_at) {
    return res.status(409).json({ error: "This attendance has already been voided." });
  }

  const now = sessionNow();
  const review = await db.transaction(async () => {
    if (status === "approved") {
      const voidResult = await db.prepare(`
        UPDATE attendance SET voided_at = ?, voided_by_user_id = ?
        WHERE id = ? AND voided_at IS NULL
      `).run(now.toISOString(), req.user.id, voidRequest.attendance_id);
      if (!voidResult.changes) return { changes: 0 };
    }
    return await db.prepare(`
      UPDATE attendance_void_requests
      SET status = ?, reviewed_by_user_id = ?, reviewed_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(status, req.user.id, databaseTimestamp(now), voidRequest.id);
  });
  if (!review.changes) {
    return res.status(409).json({ error: "This attendance void request has already been reviewed." });
  }
  res.json({ ok: true, status, student: voidRequest.full_name });
});

app.post("/api/attendance/scan", requireAttendanceScanner, async (req, res) => {
  const { qrToken, studentIdNumber, action, semester: requestedSemester } = req.body || {};
  const scanValue = typeof studentIdNumber === "string" ? studentIdNumber.trim() : qrToken;
  if (typeof scanValue !== "string" || !scanValue || !["in", "out"].includes(action)) {
    return res.status(400).json({ error: "Enter a student's email or scan a student code, then choose IN or OUT." });
  }
  const now = sessionNow();
  const { date, clock } = sessionDateAndClock(now);
  const semester = requestedSemester === undefined
    ? getSemesterNumberForDate(date)
    : Number(requestedSemester);
  if (![1, 2].includes(semester)) {
    return res.status(400).json({ error: "Choose the 1st or 2nd semester for this attendance." });
  }
  const noSession = (await loadSessionCalendar()).info(date);
  if (noSession) {
    return res.status(409).json({ error: `There is no session today (${noSession.reason}), so attendance is not recorded. An admin can hold a session on this date in Session times.` });
  }
  const student = await findStudentByAttendanceCode(scanValue);
  if (!student) return res.status(404).json({ error: "This code, email, or school ID number does not match any student. If it is a school ID card, add the ID number to the student's account first." });
  if (req.user.role !== "admin" && student.section_id !== req.user.sectionId) {
    return res.status(403).json({ error: "Scanner access is limited to students in your assigned section." });
  }

  const existing = await db.prepare("SELECT * FROM attendance WHERE user_id = ? AND session_date = ?").get(student.id, date);
  const time = new Intl.DateTimeFormat("en-CA", {
    timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).format(now);
  const schedule = await getSessionSchedule(date, student.program);
  if (action === "in") {
    if (clock < `${schedule.checkInStart}:00`) {
      return res.status(400).json({ error: `Check-in opens at ${formatTimeLabel(schedule.checkInStart)}.` });
    }
    if (existing?.check_in && !existing.voided_at) {
      return res.status(409).json({ error: `${student.full_name} is already checked in.` });
    }
    if (existing?.check_out && !existing.voided_at) {
      return res.status(409).json({ error: `${student.full_name} is already checked out.` });
    }
    const status = checkInStatus(clock, schedule.onTimeUntil);
    if (!existing) {
      await db.prepare("INSERT INTO attendance (user_id, session_date, semester, check_in, status) VALUES (?, ?, ?, ?, ?)")
        .run(student.id, date, semester, time, status);
    } else {
      await db.prepare(`
        UPDATE attendance
        SET semester = ?, check_in = ?, check_out = NULL, status = ?, voided_at = NULL, voided_by_user_id = NULL
        WHERE id = ?
      `).run(semester, time, status, existing.id);
    }
    return res.json({ ok: true, studentId: student.id, student: student.full_name, studentNumber: student.username, program: student.program, semester, action: "IN", time, status, date });
  }
  const hasActiveCheckIn = Boolean(existing?.check_in && !existing.voided_at);
  if (hasActiveCheckIn && existing.semester !== semester) {
    return res.status(409).json({ error: `This attendance is assigned to the ${existing.semester === 1 ? "1st" : "2nd"} semester. Select the same semester for Attendance OUT.` });
  }
  if (existing?.check_out && !existing.voided_at) {
    return res.status(409).json({ error: `${student.full_name} is already checked out.` });
  }
  if (!isWithinTimeWindow(clock, schedule.checkOutStart, schedule.checkOutEnd)) {
    const message = clock < `${schedule.checkOutStart}:00`
      ? `Check-out opens at ${formatTimeLabel(schedule.checkOutStart)}.`
      : `Check-out closes at ${formatTimeLabel(schedule.checkOutEnd)}.`;
    return res.status(400).json({ error: message });
  }
  if (!hasActiveCheckIn) {
    if (existing) {
      await db.prepare(`
        UPDATE attendance
        SET semester = ?, check_in = NULL, check_out = ?, status = 'late',
            voided_at = NULL, voided_by_user_id = NULL
        WHERE id = ?
      `).run(semester, time, existing.id);
    } else {
      await db.prepare(`
        INSERT INTO attendance (user_id, session_date, semester, check_out, status)
        VALUES (?, ?, ?, ?, 'late')
      `).run(student.id, date, semester, time);
    }
    return res.json({ ok: true, studentId: student.id, student: student.full_name, studentNumber: student.username, program: student.program, semester, action: "OUT", time, status: "late", date });
  }
  await db.prepare("UPDATE attendance SET check_out = ? WHERE id = ?").run(time, existing.id);
  res.json({ ok: true, studentId: student.id, student: student.full_name, studentNumber: student.username, program: student.program, semester, action: "OUT", time, status: existing.status, date });
});

function mobileScanFailure(eventId, reason) {
  return { eventId, result: "rejected", reason };
}

async function applyMobileScan(event, scanner, captured) {
  const student = await findStudentByAttendanceCode(event.code);
  if (!student) return mobileScanFailure(event.eventId, "Student code is not in the website roster.");
  if (scanner.role !== "admin" && student.section_id !== scanner.sectionId) {
    return mobileScanFailure(event.eventId, "Student is outside your assigned section.");
  }
  const { date, clock } = sessionDateAndClock(captured);
  const noSession = (await loadSessionCalendar()).info(date);
  if (noSession) return mobileScanFailure(event.eventId, `No session on ${date} (${noSession.reason}).`);
  const time = new Intl.DateTimeFormat("en-CA", {
    timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).format(captured);
  const schedule = await getSessionSchedule(date, student.program);
  const existing = await db.prepare("SELECT * FROM attendance WHERE user_id = ? AND session_date = ?")
    .get(student.id, date);
  const accepted = (status) => ({
    eventId: event.eventId, result: "accepted", student: student.full_name,
    date, time, action: event.action, attendanceStatus: status
  });

  if (event.action === "IN") {
    if (clock < `${schedule.checkInStart}:00`) {
      return mobileScanFailure(event.eventId, `Check-in opens at ${formatTimeLabel(schedule.checkInStart)}.`);
    }
    if ((existing?.check_in || existing?.check_out) && !existing.voided_at) {
      return mobileScanFailure(event.eventId, "Attendance is already recorded for this student and date.");
    }
    const status = checkInStatus(clock, schedule.onTimeUntil);
    if (existing) {
      await db.prepare(`
        UPDATE attendance SET semester = ?, check_in = ?, check_out = NULL, status = ?,
          voided_at = NULL, voided_by_user_id = NULL WHERE id = ?
      `).run(event.semester, time, status, existing.id);
    } else {
      await db.prepare(`
        INSERT INTO attendance (user_id, session_date, semester, check_in, status)
        VALUES (?, ?, ?, ?, ?)
      `).run(student.id, date, event.semester, time, status);
    }
    return accepted(status);
  }

  const hasCheckIn = Boolean(existing?.check_in && !existing.voided_at);
  if (hasCheckIn && existing.semester !== event.semester) {
    return mobileScanFailure(event.eventId, "Check-out must use the same semester as check-in.");
  }
  if (existing?.check_out && !existing.voided_at) {
    return mobileScanFailure(event.eventId, "Check-out is already recorded for this student and date.");
  }
  if (!isWithinTimeWindow(clock, schedule.checkOutStart, schedule.checkOutEnd)) {
    return mobileScanFailure(event.eventId, "The captured check-out time is outside the session window.");
  }
  if (!hasCheckIn) {
    if (existing) {
      await db.prepare(`
        UPDATE attendance SET semester = ?, check_in = NULL, check_out = ?, status = 'late',
          voided_at = NULL, voided_by_user_id = NULL WHERE id = ?
      `).run(event.semester, time, existing.id);
    } else {
      await db.prepare(`
        INSERT INTO attendance (user_id, session_date, semester, check_out, status)
        VALUES (?, ?, ?, ?, 'late')
      `).run(student.id, date, event.semester, time);
    }
    return accepted("late");
  }
  await db.prepare("UPDATE attendance SET check_out = ? WHERE id = ?").run(time, existing.id);
  return accepted(existing.status);
}

app.post("/api/mobile/attendance/sync", requireMobileBearer, requireAttendanceScanner, async (req, res) => {
  const events = req.body?.events;
  if (!Array.isArray(events) || events.length < 1 || events.length > 50) {
    return res.status(400).json({ error: "Send 1 to 50 saved scans per request." });
  }
  const results = new Array(events.length);
  const ordered = events.map((event, index) => ({ event, index }))
    .sort((a, b) => String(a.event?.capturedUtc).localeCompare(String(b.event?.capturedUtc)));
  for (const { event, index } of ordered) {
    const eventId = typeof event?.eventId === "string" ? event.eventId : "";
    const code = typeof event?.code === "string" ? event.code.trim() : "";
    const capturedUtc = typeof event?.capturedUtc === "string" ? event.capturedUtc : "";
    const captured = new Date(capturedUtc);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventId) ||
        !code || code.length > 254 || !["IN", "OUT"].includes(event.action) ||
        ![1, 2].includes(event.semester) ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(capturedUtc) ||
        Number.isNaN(captured.getTime())) {
      results[index] = mobileScanFailure(eventId, "Saved scan has invalid fields.");
      continue;
    }
    const normalized = { eventId, code, action: event.action, semester: event.semester, capturedUtc };
    const fingerprint = tokenHash(JSON.stringify([req.user.id, normalized]));
    try {
      results[index] = await db.transaction(async () => {
        const previous = await db.prepare("SELECT fingerprint, response_json FROM mobile_scan_events WHERE event_id = ?")
          .get(eventId);
        if (previous) {
          return previous.fingerprint === fingerprint
            ? JSON.parse(previous.response_json)
            : mobileScanFailure(eventId, "Event ID was already used for a different scan.");
        }
        const age = sessionNow().getTime() - captured.getTime();
        if (age < -5 * 60 * 1000 || age > 7 * 24 * 60 * 60 * 1000) {
          return mobileScanFailure(eventId, "Saved scan is outside the seven-day sync window.");
        }
        const result = await applyMobileScan(normalized, req.user, captured);
        if (result.result === "accepted") {
          await db.prepare(`
            INSERT INTO mobile_scan_events (event_id, scanner_user_id, fingerprint, response_json, created_at)
            VALUES (?, ?, ?, ?, ?)
          `).run(eventId, req.user.id, fingerprint, JSON.stringify(result), databaseTimestamp());
        }
        return result;
      });
    } catch (error) {
      if (error.code !== "SQLITE_CONSTRAINT_UNIQUE") throw error;
      const previous = await db.prepare("SELECT fingerprint, response_json FROM mobile_scan_events WHERE event_id = ?")
        .get(eventId);
      results[index] = previous?.fingerprint === fingerprint
        ? JSON.parse(previous.response_json)
        : mobileScanFailure(eventId, "Attendance was already recorded for this student and date.");
    }
  }
  const acceptedCount = results.filter((result) => result?.result === "accepted").length;
  if (acceptedCount) {
    req.audit = { action: "Synced field scanner attendance", details: `${acceptedCount} accepted scan(s)` };
  }
  res.json({ results });
});

async function findStudentByAttendanceCode(scanValue) {
  return await db.prepare(`
    SELECT users.id, users.full_name, users.username, users.program, users.section_id, sections.name AS section_name
    FROM users LEFT JOIN sections ON sections.id = users.section_id
    WHERE users.role = 'student' AND (users.qr_token = ? OR users.username = ? OR users.student_number = ?)
    ORDER BY CASE WHEN users.qr_token = ? THEN 0 ELSE 1 END
    LIMIT 1
  `).get(scanValue, scanValue, scanValue.trim().toUpperCase(), scanValue);
}

async function requireStudentCodeAccess(req, res, next) {
  const userId = Number(req.params.userId);
  if (!Number.isInteger(userId)) return res.status(404).json({ error: "Student not found." });
  const student = await db.prepare("SELECT id, section_id, qr_token FROM users WHERE id = ? AND role = 'student'").get(userId);
  if (!student) return res.status(404).json({ error: "Student not found." });
  const authorized = req.user.role === "admin" ||
    (req.user.role === "student" && req.user.id === student.id) ||
    (req.user.role === "facilitator" && req.user.sectionId && req.user.sectionId === student.section_id);
  if (!authorized) return res.status(403).json({ error: "You can only view attendance codes for your own account or assigned section." });
  if (!student.qr_token) return res.status(409).json({ error: "Attendance codes have not been generated for this student." });
  req.studentCode = student;
  next();
}

app.get("/api/qr/:userId", requireAuth, requireStudentCodeAccess, asyncRoute(async (req, res) => {
  const student = req.studentCode;
  res.type("png").send(await QRCode.toBuffer(student.qr_token, {
    width: 240,
    margin: 2,
    color: { dark: "#000000", light: "#FFFFFF" }
  }));
}));

app.get("/api/barcode/:userId", requireAuth, requireStudentCodeAccess, asyncRoute(async (req, res) => {
  const student = req.studentCode;
  const barcode = await bwipjs.toBuffer({
    bcid: "code128",
    text: student.qr_token,
    scale: 3,
    height: 15,
    includetext: true,
    textxalign: "center",
    barcolor: "000000",
    backgroundcolor: "FFFFFF",
    paddingwidth: 8,
    paddingheight: 8
  });
  res.type("png").send(barcode);
}));

app.get("/api/assignments", requireAuth, async (req, res) => {
  let rows;
  // Staff can list archived assignments; students only see active ones.
  const archived = req.query.archived === "1" && req.user.role !== "student";
  const archiveFilter = archived ? "assignments.archived_at IS NOT NULL" : "assignments.archived_at IS NULL";
  if (req.user.role === "admin") {
    rows = await db.prepare(`
      SELECT assignments.id, assignments.title, assignments.instructions, assignments.open_date,
             assignments.due_date, assignments.created_at, assignments.section_id, assignments.archived_at,
             sections.name AS section_name,
             COUNT(submissions.id) AS submission_count
      FROM assignments LEFT JOIN sections ON sections.id = assignments.section_id
      LEFT JOIN submissions ON submissions.assignment_id = assignments.id
      WHERE ${archiveFilter}
      GROUP BY assignments.id, sections.name ORDER BY assignments.created_at DESC
    `).all()
  } else if (req.user.role === "facilitator") {
    const sectionId = req.user.sectionId || -1;
    rows = await db.prepare(`
      SELECT assignments.id, assignments.title, assignments.instructions, assignments.open_date,
             assignments.due_date, assignments.created_at, assignments.section_id, assignments.archived_at,
             sections.name AS section_name,
             COUNT(users.id) AS submission_count
      FROM assignments
      LEFT JOIN sections ON sections.id = assignments.section_id
      LEFT JOIN submissions ON submissions.assignment_id = assignments.id
      LEFT JOIN users ON users.id = submissions.user_id AND users.section_id = ?
      WHERE (assignments.section_id IS NULL OR assignments.section_id = ?) AND ${archiveFilter}
      GROUP BY assignments.id, sections.name ORDER BY assignments.created_at DESC
    `).all(sectionId, sectionId)
  } else {
    const sectionId = req.user.sectionId || -1;
    rows = await db.prepare(`
      SELECT assignments.id, assignments.title, assignments.instructions, assignments.open_date,
             assignments.due_date, CASE WHEN assignments.section_id IS NULL THEN 0 ELSE 1 END AS is_activity,
             submissions.content AS submission, submissions.submitted_at,
             latest_submission.id AS submission_id
      FROM assignments LEFT JOIN submissions
        ON submissions.assignment_id = assignments.id AND submissions.user_id = ?
      LEFT JOIN submission_history AS latest_submission
        ON latest_submission.id = (
          SELECT MAX(id) FROM submission_history
          WHERE assignment_id = assignments.id AND user_id = ?
        )
      WHERE (assignments.section_id IS NULL OR assignments.section_id = ?) AND assignments.archived_at IS NULL
      ORDER BY assignments.created_at DESC
    `).all(req.user.id, req.user.id, sectionId);
  }
  res.json(await Promise.all(rows.map(async (item) => ({
    ...item,
    files: await getFileLinks(`
      SELECT stored_files.id, stored_files.original_name, stored_files.size_bytes
      FROM assignment_files JOIN stored_files ON stored_files.id = assignment_files.file_id
      WHERE assignment_files.assignment_id = ?
      ORDER BY stored_files.id
    `, item.id),
    submissionFiles: item.submission_id
      ? await getFileLinks(`
        SELECT stored_files.id, stored_files.original_name, stored_files.size_bytes
        FROM submission_files JOIN stored_files ON stored_files.id = submission_files.file_id
        WHERE submission_files.submission_id = ?
        ORDER BY stored_files.id
      `, item.submission_id)
      : []
  }))));
});

app.post("/api/assignments", requireAuth, upload.array("files", maxAttachments), async (req, res) => {
  if (!["admin", "facilitator"].includes(req.user.role)) {
    return res.status(403).json({ error: "Only admins and facilitators may post assignments." });
  }
  if (req.user.role === "facilitator" && !req.user.sectionId) {
    return res.status(409).json({ error: "Ask an admin to assign your facilitator account to a section before posting activities." });
  }
  const { title, instructions, openDate, dueDate } = req.body || {};
  if (typeof title !== "string" || title.trim().length < 1 || title.trim().length > 120 ||
      typeof instructions !== "string" || instructions.trim().length < 1 || instructions.trim().length > 5000 ||
      (openDate && !isValidDateString(openDate)) || (dueDate && !isValidDateString(dueDate)) ||
      (openDate && dueDate && openDate > dueDate)) {
    return res.status(400).json({ error: "Enter a title and instructions, and a valid open-to-due date range." });
  }
  validateAttachments(req.files);
  const result = await db.prepare(`
    INSERT INTO assignments (title, instructions, open_date, due_date, section_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    RETURNING id
  `).run(
    title.trim(),
    instructions.trim(),
    openDate || null,
    dueDate || null,
    req.user.role === "facilitator" ? req.user.sectionId : null,
    databaseTimestamp()
  );
  req.audit = { details: title.trim() };
  const fileIds = await saveUploadedFiles(req.files, req.user.id);
  await linkUploadedFiles(
    "INSERT INTO assignment_files (assignment_id, file_id) VALUES (?, ?)",
    Number(result.lastInsertRowid),
    fileIds
  );
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

// Admins manage every assignment; facilitators manage the activities posted for their own section.
async function findManageableAssignment(req, res) {
  if (!["admin", "facilitator"].includes(req.user.role)) {
    res.status(403).json({ error: "Only admins and facilitators can manage assignments." });
    return null;
  }
  const id = Number(req.params.id);
  const assignment = Number.isInteger(id) ? await db.prepare("SELECT * FROM assignments WHERE id = ?").get(id) : null;
  if (!assignment) {
    res.status(404).json({ error: "Assignment not found." });
    return null;
  }
  if (req.user.role === "facilitator" && (!assignment.section_id || assignment.section_id !== req.user.sectionId)) {
    res.status(403).json({ error: "You can manage only the activities posted for your assigned section." });
    return null;
  }
  return assignment;
}

app.patch("/api/assignments/:id", requireAuth, upload.array("files", maxAttachments), async (req, res) => {
  const assignment = await findManageableAssignment(req, res);
  if (!assignment) return;
  const { title, instructions, openDate, dueDate } = req.body || {};
  if (typeof title !== "string" || title.trim().length < 1 || title.trim().length > 120 ||
      typeof instructions !== "string" || instructions.trim().length < 1 || instructions.trim().length > 5000 ||
      (openDate && !isValidDateString(openDate)) || (dueDate && !isValidDateString(dueDate)) ||
      (openDate && dueDate && openDate > dueDate)) {
    return res.status(400).json({ error: "Enter a title and instructions, and a valid open-to-due date range." });
  }
  await db.transaction(async () => {
    await db.prepare("UPDATE assignments SET title = ?, instructions = ?, open_date = ?, due_date = ? WHERE id = ?")
      .run(title.trim(), instructions.trim(), openDate || null, dueDate || null, assignment.id);
    if (req.files?.length || req.body.removeFile) await updateAttachments(req, "assignment", assignment.id);
  });
  req.audit = { details: assignment.title === title.trim() ? title.trim() : `${assignment.title} → ${title.trim()}` };
  res.json({ ok: true });
});

app.delete("/api/assignments/:id", requireAuth, async (req, res) => {
  const assignment = await findManageableAssignment(req, res);
  if (!assignment) return;
  await db.transaction(async () => {
    const files = await db.prepare(`
      SELECT file_id FROM assignment_files WHERE assignment_id = ?
      UNION
      SELECT submission_files.file_id FROM submission_files
      JOIN submission_history ON submission_history.id = submission_files.submission_id
      WHERE submission_history.assignment_id = ?
    `).all(assignment.id, assignment.id);
    await db.prepare("DELETE FROM assignments WHERE id = ?").run(assignment.id);
    for (const file of files) await db.prepare("DELETE FROM stored_files WHERE id = ?").run(file.file_id);
  });
  req.audit = { details: assignment.title };
  res.json({ ok: true });
});

app.post("/api/assignments/:id/archive", requireAuth, async (req, res) => {
  const assignment = await findManageableAssignment(req, res);
  if (!assignment) return;
  const archive = req.body?.archived !== false;
  await db.prepare("UPDATE assignments SET archived_at = ? WHERE id = ?")
    .run(archive ? databaseTimestamp() : null, assignment.id);
  req.audit = { action: archive ? "Archived an assignment" : "Restored an assignment from the archive", details: assignment.title };
  res.json({ ok: true, archived: archive });
});

async function storedFileContent(file) {
  if (file.content) return Buffer.from(file.content);
  // Attachments uploaded before files were stored in the database live in DATA_DIR/uploads.
  const filePath = path.join(uploadDirectory, file.storage_name);
  return fs.existsSync(filePath) ? fs.readFileSync(filePath) : null;
}

// One ZIP per assignment: its details, every submission revision as a spreadsheet, and all attachments.
async function buildAssignmentArchive(assignment) {
  const section = assignment.section_id
    ? await db.prepare("SELECT name FROM sections WHERE id = ?").get(assignment.section_id)
    : null;
  const entries = [];
  const attachmentNames = [];
  const assignmentFiles = await db.prepare(`
    SELECT stored_files.* FROM assignment_files JOIN stored_files ON stored_files.id = assignment_files.file_id
    WHERE assignment_files.assignment_id = ? ORDER BY stored_files.id
  `).all(assignment.id);
  for (const file of assignmentFiles) {
    const content = await storedFileContent(file);
    const name = `attachments/assignment/${file.id}-${safeFileName(file.original_name)}`;
    if (content) entries.push({ name, content });
    attachmentNames.push(content ? name : `${file.original_name} (file missing)`);
  }
  const history = await db.prepare(`
    SELECT submission_history.id, submission_history.content, submission_history.submitted_at,
           users.full_name, users.username, users.student_number, users.program, sections.name AS section_name
    FROM submission_history JOIN users ON users.id = submission_history.user_id
    LEFT JOIN sections ON sections.id = users.section_id
    WHERE submission_history.assignment_id = ?
    ORDER BY LOWER(users.full_name), users.username, submission_history.submitted_at, submission_history.id
  `).all(assignment.id);
  const rows = [["Student", "Email / username", "School ID", "Program", "Section", "Revision", "Submitted at (UTC)", "Response", "Attachments"]];
  const revisions = new Map();
  for (const item of history) {
    const revision = (revisions.get(item.username) || 0) + 1;
    revisions.set(item.username, revision);
    const files = await db.prepare(`
      SELECT stored_files.* FROM submission_files JOIN stored_files ON stored_files.id = submission_files.file_id
      WHERE submission_files.submission_id = ? ORDER BY stored_files.id
    `).all(item.id);
    const names = [];
    for (const file of files) {
      const content = await storedFileContent(file);
      const name = `attachments/submissions/${safeFileName(`${item.full_name} (${item.username})`)}/revision-${revision}/${file.id}-${safeFileName(file.original_name)}`;
      if (content) entries.push({ name, content });
      names.push(content ? name : `${file.original_name} (file missing)`);
    }
    rows.push([item.full_name, item.username, item.student_number, item.program, item.section_name,
      revision, item.submitted_at, item.content, names.join("; ")]);
  }
  const summary = [
    `Title: ${assignment.title}`,
    `Audience: ${section ? section.name : "All sections"}`,
    `Opens: ${assignment.open_date || "immediately"}`,
    `Closes: ${assignment.due_date || "no closing date"}`,
    `Posted (UTC): ${assignment.created_at}`,
    `Archived (UTC): ${assignment.archived_at || "not archived"}`,
    `Exported (UTC): ${databaseTimestamp()}`,
    `Students who submitted: ${revisions.size}`,
    `Submission revisions: ${history.length}`,
    `Assignment attachments: ${attachmentNames.length ? attachmentNames.join("; ") : "none"}`,
    "",
    "Instructions:",
    assignment.instructions
  ].join("\r\n");
  return createZip([
    { name: "assignment.txt", content: `${summary}\r\n` },
    { name: "submissions.csv", content: csv(rows) },
    ...entries
  ]);
}

app.get("/api/archives/exports", requireAdmin, async (req, res) => {
  const nas = nasSettings();
  res.json({
    nas: nas ? { configured: true, destination: nas.displayUrl } : { configured: false },
    exports: await db.prepare(`
      SELECT id, assignment_id, title, file_name, destination, size_bytes, status, error, created_by_name, created_at
      FROM archive_exports ORDER BY id DESC LIMIT 200
    `).all()
  });
});

app.post("/api/assignments/:id/nas", requireAdmin, async (req, res) => {
  const assignment = await findManageableAssignment(req, res);
  if (!assignment) return;
  const nas = nasSettings();
  if (!nas) {
    return res.status(503).json({ error: "The NAS is not connected yet. Set NAS_WEBDAV_URL, NAS_USERNAME, and NAS_PASSWORD, then redeploy." });
  }
  const archive = await buildAssignmentArchive(assignment);
  const stamp = databaseTimestamp().replace(/[-: ]/g, "").replace(/^(\d{8})(\d{6})$/, "$1-$2");
  const slug = assignment.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "assignment";
  const fileName = `nstp-archive-${stamp}-${slug}-a${assignment.id}.zip`;
  let status = "sent";
  let failure = null;
  try {
    await uploadToNas(nas, fileName, archive);
  } catch (error) {
    status = "failed";
    failure = error.message;
  }
  await db.prepare(`
    INSERT INTO archive_exports (assignment_id, title, file_name, destination, size_bytes, status, error, created_by_name, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(assignment.id, assignment.title, fileName, nas.displayUrl, archive.length, status, failure, req.user.fullName, databaseTimestamp());
  if (failure) {
    await writeAudit(req.user, "Failed to send an archive to the NAS", `${assignment.title}: ${failure}`);
    return res.status(502).json({ error: `The NAS did not accept the archive: ${failure}` });
  }
  req.audit = { details: `${assignment.title} → ${fileName}` };
  res.json({ ok: true, fileName, destination: nas.displayUrl, size: archive.length });
});

app.post("/api/assignments/:id/submissions", upload.array("files", maxAttachments), async (req, res) => {
  if (req.user.role !== "student") {
    return res.status(403).json({ error: "Only students may submit assignments." });
  }
  const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
  const assignmentId = Number(req.params.id);
  if (!Number.isInteger(assignmentId) || content.length < 1 || content.length > 10000) {
    return res.status(400).json({ error: "A response of 1–10,000 characters is required." });
  }
  const assignment = await db.prepare("SELECT title, open_date, due_date, section_id, archived_at FROM assignments WHERE id = ?").get(assignmentId);
  const today = sessionDateAndClock().date;
  if (!assignment || assignment.archived_at) {
    return res.status(404).json({ error: assignment ? "This assignment has been archived and no longer accepts responses." : "Assignment not found." });
  }
  req.audit = { details: assignment.title };
  if (assignment.section_id && assignment.section_id !== req.user.sectionId) {
    return res.status(404).json({ error: "Assignment not found." });
  }
  validateAttachments(req.files);
  if (assignment.open_date && today < assignment.open_date) {
    return res.status(400).json({ error: "This assignment is not open yet." });
  }
  if (assignment.due_date && today > assignment.due_date) {
    return res.status(400).json({ error: "The due date has passed; submissions are closed." });
  }
  await db.transaction(async () => {
    const files = await revisionFiles(req, assignmentId);
    const submittedAt = databaseTimestamp();
    const history = await db.prepare(`
      INSERT INTO submission_history (assignment_id, user_id, content, submitted_at)
      VALUES (?, ?, ?, ?)
      RETURNING id
    `).run(assignmentId, req.user.id, content, submittedAt);
    await db.prepare(`
      INSERT INTO submissions (assignment_id, user_id, content, submitted_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(assignment_id, user_id) DO UPDATE SET content = excluded.content, submitted_at = excluded.submitted_at
    `).run(assignmentId, req.user.id, content, submittedAt);
    const fileIds = await saveUploadedFiles(files, req.user.id);
    await linkUploadedFiles(
      "INSERT INTO submission_files (submission_id, file_id) VALUES (?, ?)",
      Number(history.lastInsertRowid),
      fileIds
    );
  });
  res.json({ ok: true });
});

app.get("/api/assignments/:id/submissions", requireAuth, async (req, res) => {
  if (!["admin", "facilitator"].includes(req.user.role)) {
    return res.status(403).json({ error: "Staff access is required to review submissions." });
  }
  const id = Number(req.params.id);
  const assignment = Number.isInteger(id)
    ? await db.prepare("SELECT section_id FROM assignments WHERE id = ?").get(id)
    : null;
  if (!assignment) {
    return res.status(404).json({ error: "Assignment not found." });
  }
  if (req.user.role === "facilitator" && assignment.section_id && assignment.section_id !== req.user.sectionId) {
    return res.status(403).json({ error: "You can review assignments only for your assigned section." });
  }
  let sectionFilter = "";
  const parameters = [id];
  if (req.user.role === "facilitator") {
    sectionFilter = "AND users.section_id = ?";
    parameters.push(req.user.sectionId || -1);
  }
  const rows = await db.prepare(`
    SELECT users.id AS user_id, users.full_name, users.username, sections.name AS section_name,
           submission_history.id AS submission_id, submission_history.content, submission_history.submitted_at
    FROM submission_history JOIN users ON users.id = submission_history.user_id
    LEFT JOIN sections ON sections.id = users.section_id
    WHERE submission_history.assignment_id = ? ${sectionFilter}
    ORDER BY LOWER(sections.name), LOWER(users.full_name), submission_history.submitted_at
  `).all(...parameters);
  res.json(await Promise.all(rows.map(async (item) => ({
    ...item,
    files: await getFileLinks(`
      SELECT stored_files.id, stored_files.original_name, stored_files.size_bytes
      FROM submission_files JOIN stored_files ON stored_files.id = submission_files.file_id
      WHERE submission_files.submission_id = ?
      ORDER BY stored_files.id
    `, item.submission_id)
  }))));
});

app.get("/api/assignments/:id/history", requireAuth, async (req, res) => {
  if (req.user.role !== "student") return res.status(403).json({ error: "Student access is required." });
  const assignmentId = Number(req.params.id);
  const assignment = Number.isInteger(assignmentId)
    ? await db.prepare("SELECT section_id FROM assignments WHERE id = ?").get(assignmentId)
    : null;
  if (!assignment || (assignment.section_id && assignment.section_id !== req.user.sectionId)) {
    return res.status(404).json({ error: "Assignment not found." });
  }
  const rows = await db.prepare(`
    SELECT id, content, submitted_at FROM submission_history
    WHERE assignment_id = ? AND user_id = ? ORDER BY submitted_at
  `).all(assignmentId, req.user.id);
  res.json(await Promise.all(rows.map(async (item) => ({
    ...item,
    files: await getFileLinks(`
      SELECT stored_files.id, stored_files.original_name, stored_files.size_bytes
      FROM submission_files JOIN stored_files ON stored_files.id = submission_files.file_id
      WHERE submission_files.submission_id = ?
      ORDER BY stored_files.id
    `, item.id)
  }))));
});

app.get("/api/files/:id", requireAuth, async (req, res) => {
  const fileId = Number(req.params.id);
  const file = await db.prepare("SELECT * FROM stored_files WHERE id = ?").get(fileId);
  if (!file) return res.status(404).json({ error: "Attachment not found." });
  const assignmentFile = await db.prepare(`
    SELECT assignments.section_id
    FROM assignment_files JOIN assignments ON assignments.id = assignment_files.assignment_id
    WHERE assignment_files.file_id = ?
  `).get(fileId);
  const submissionOwner = await db.prepare(`
    SELECT users.id, users.section_id FROM submission_files
    JOIN submission_history ON submission_history.id = submission_files.submission_id
    JOIN users ON users.id = submission_history.user_id
    WHERE submission_files.file_id = ?
  `).get(fileId);
  const excuseOwner = await db.prepare(`
    SELECT users.id, users.section_id FROM excuse_files
    JOIN excuse_requests ON excuse_requests.id = excuse_files.excuse_id
    JOIN users ON users.id = excuse_requests.user_id
    WHERE excuse_files.file_id = ?
  `).get(fileId);
  const transferOwner = await db.prepare(`
    SELECT program_transfer_requests.user_id AS id FROM program_transfer_files
    JOIN program_transfer_requests ON program_transfer_requests.id = program_transfer_files.transfer_id
    WHERE program_transfer_files.file_id = ?
  `).get(fileId);
  // Transfer request files: the student who sent them and admins (who review transfers).
  const canAccessTransfer = transferOwner && (req.user.role === "admin" || (req.user.role === "student" && req.user.id === transferOwner.id));
  const profilePhotoOwner = await db.prepare(`
    SELECT users.id, users.section_id FROM facilitator_profiles JOIN users ON users.id = facilitator_profiles.user_id
    WHERE facilitator_profiles.photo_file_id = ?
  `).get(fileId);
  // Facilitator photos: admins, the facilitator, and everyone in that facilitator's section.
  const canAccessProfilePhoto = profilePhotoOwner && (
    req.user.role === "admin" ||
    req.user.id === profilePhotoOwner.id ||
    (profilePhotoOwner.section_id !== null && req.user.sectionId === profilePhotoOwner.section_id)
  );
  const canAccessSubmission = submissionOwner && (
    req.user.role === "admin" ||
    (req.user.role === "facilitator" && req.user.sectionId === submissionOwner.section_id) ||
    (req.user.role === "student" && req.user.id === submissionOwner.id)
  );
  const canAccessExcuse = excuseOwner && (
    req.user.role === "admin" ||
    (req.user.role === "facilitator" && req.user.sectionId && req.user.sectionId === excuseOwner.section_id) ||
    (req.user.role === "student" && req.user.id === excuseOwner.id)
  );
  const canAccessAssignment = assignmentFile && (
    req.user.role === "admin" ||
    assignmentFile.section_id === null ||
    assignmentFile.section_id === req.user.sectionId
  );
  if (!canAccessAssignment && !canAccessSubmission && !canAccessExcuse && !canAccessTransfer && !canAccessProfilePhoto) {
    return res.status(403).json({ error: "You cannot access this attachment." });
  }
  res.set("X-Content-Type-Options", "nosniff");
  if (!canAccessProfilePhoto) res.set("Content-Security-Policy", "default-src 'none'; sandbox");
  if (file.content) {
    if (canAccessProfilePhoto) return res.type(file.mime_type).send(file.content);
    res.attachment(file.original_name);
    return res.type(file.mime_type).send(file.content);
  }
  // Attachments uploaded before files were stored in the database live in DATA_DIR/uploads.
  const filePath = path.join(uploadDirectory, file.storage_name);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: "Attachment file is missing." });
  res.type(file.mime_type).download(filePath, file.original_name);
});

app.get("/api/excuses", requireAuth, async (req, res) => {
  let where = "1 = 1";
  const parameters = [];
  if (req.user.role === "student") {
    where = "excuse_requests.user_id = ?";
    parameters.push(req.user.id);
  } else if (req.user.role === "facilitator") {
    where = "users.section_id = ?";
    parameters.push(req.user.sectionId || -1);
  }
  const rows = await db.prepare(`
    SELECT excuse_requests.id, excuse_requests.session_date, excuse_requests.reason,
           excuse_requests.status, excuse_requests.created_at, excuse_requests.reviewed_at,
           users.id AS user_id, users.full_name, users.username, users.section_id,
           sections.name AS section_name,
           reviewer.full_name AS reviewer_name
    FROM excuse_requests JOIN users ON users.id = excuse_requests.user_id
    LEFT JOIN sections ON sections.id = users.section_id
    LEFT JOIN users AS reviewer ON reviewer.id = excuse_requests.reviewed_by_user_id
    WHERE ${where}
    ORDER BY excuse_requests.created_at DESC
  `).all(...parameters);
  res.json(await Promise.all(rows.map(async (item) => ({
    ...item,
    files: await getFileLinks(`
      SELECT stored_files.id, stored_files.original_name, stored_files.size_bytes
      FROM excuse_files JOIN stored_files ON stored_files.id = excuse_files.file_id
      WHERE excuse_files.excuse_id = ?
      ORDER BY stored_files.id
    `, item.id)
  }))));
});

// Recheck the calendar on each write in case a session changed while the form was open.
async function excuseDateError(date) {
  if (!isValidDateString(date) || date > sessionDateAndClock().date || !isSaturdayDate(date)) {
    return "Choose a Saturday session on or before today.";
  }
  const off = (await loadSessionCalendar()).info(date);
  return off ? `No session on ${date} (${off.reason}). Choose another Saturday.` : null;
}

app.post("/api/excuses", upload.array("files", maxAttachments), async (req, res) => {
  if (req.user.role !== "student") {
    return res.status(403).json({ error: "Only students may submit excuse letters." });
  }
  const sessionDate = req.body?.sessionDate;
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  const dateError = await excuseDateError(sessionDate);
  if (dateError) return res.status(400).json({ error: dateError });
  if (!reason || reason.length > 2000 || !req.files?.length) {
    return res.status(400).json({ error: `Enter a reason for a current or past date and attach 1–${maxAttachments} files (10 MiB each maximum).` });
  }
  const existing = await db.prepare(`
    SELECT id FROM excuse_requests
    WHERE user_id = ? AND session_date = ? AND status IN ('pending', 'approved')
  `).get(req.user.id, sessionDate);
  if (existing) {
    return res.status(409).json({ error: "An excuse letter for this date is already pending or marked excused." });
  }
  validateAttachments(req.files);
  const result = await db.transaction(async () => {
    const result = await db.prepare(`
      INSERT INTO excuse_requests (user_id, session_date, reason, status, created_at)
      VALUES (?, ?, ?, 'pending', ?)
      RETURNING id
    `).run(req.user.id, sessionDate, reason, databaseTimestamp());
    const fileIds = await saveUploadedFiles(req.files, req.user.id);
    await linkUploadedFiles(
      "INSERT INTO excuse_files (excuse_id, file_id) VALUES (?, ?)",
      Number(result.lastInsertRowid),
      fileIds
    );
    return result;
  });
  res.status(201).json({ id: Number(result.lastInsertRowid), status: "pending" });
});

app.put("/api/excuses/:id", requireAuth, upload.array("files", maxAttachments), async (req, res) => {
  if (req.user.role !== "student") return res.status(403).json({ error: "Only students can edit their own letters." });
  const id = Number(req.params.id);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  const date = req.body?.sessionDate;
  const dateError = await excuseDateError(date);
  if (dateError) return res.status(400).json({ error: dateError });
  if (!Number.isSafeInteger(id) || !reason || reason.length > 2000) {
    return res.status(400).json({ error: "Enter a reason and a current or past attendance date." });
  }
  const updated = await db.transaction(async () => {
    const change = await db.prepare(`
      UPDATE excuse_requests SET session_date = ?, reason = ?
      WHERE id = ? AND user_id = ? AND status = 'pending'
        AND NOT EXISTS (SELECT 1 FROM excuse_requests WHERE id <> ? AND user_id = ? AND session_date = ? AND status IN ('pending','approved'))
    `).run(date, reason, id, req.user.id, id, req.user.id, date);
    if (change.changes) await updateAttachments(req, "excuse", id);
    return change.changes;
  });
  if (!updated) return res.status(409).json({ error: "Only your pending letters can be edited. Check that the date has no other pending or approved letter." });
  req.audit = { details: `Excuse letter #${id} · ${date}` };
  res.json({ ok: true });
});

app.patch("/api/excuses/:id", requireAuth, async (req, res) => {
  if (!["admin", "facilitator"].includes(req.user.role)) {
    return res.status(403).json({ error: "Only a facilitator or admin can review excuse letters." });
  }
  const status = req.body?.status;
  if (!["approved", "rejected"].includes(status)) {
    return res.status(400).json({ error: "Choose excused or unexcused." });
  }
  const request = await db.prepare(`
    SELECT excuse_requests.id, excuse_requests.status, users.section_id
    FROM excuse_requests JOIN users ON users.id = excuse_requests.user_id
    WHERE excuse_requests.id = ?
  `).get(Number(req.params.id));
  if (!request) return res.status(404).json({ error: "Excuse letter not found." });
  if (req.user.role === "facilitator" && (!req.user.sectionId || request.section_id !== req.user.sectionId)) {
    return res.status(403).json({ error: "You can review excuse letters only for students in your assigned section." });
  }
  if (request.status !== "pending") return res.status(409).json({ error: "This excuse letter has already been reviewed." });
  const decision = await db.prepare(`
    UPDATE excuse_requests SET status = ?, reviewed_by_user_id = ?, reviewed_at = ?
    WHERE id = ? AND status = 'pending'
  `).run(status, req.user.id, databaseTimestamp(), request.id);
  if (!decision.changes) return res.status(409).json({ error: "This letter has already been reviewed." });
  req.audit = { details: `Excuse letter #${request.id}: ${status === "approved" ? "excused" : "unexcused"}` };
  res.json({ ok: true, status });
});

app.use(express.static(path.join(__dirname, "public"), {
  setHeaders(res, filePath) {
    if (path.extname(filePath) === ".html") res.setHeader("Cache-Control", "no-store");
  }
}));
app.get("/{*path}", async (req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "API endpoint not found." });
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.use((error, req, res, next) => {
  if (error instanceof StaffingError) return res.status(409).json({ error: error.message });
  if (error instanceof AttachmentError) return res.status(400).json({ error: error.message });
  console.error(error);
  if (res.headersSent) return next(error);
  if (error instanceof multer.MulterError) {
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    return res.status(status).json({
      error: error.code === "LIMIT_FILE_SIZE"
        ? "Attachments must be 10 MiB or smaller."
        : `You can attach up to ${maxAttachments} files per upload.`
    });
  }
  res.status(500).json({ error: "An unexpected server error occurred." });
});

async function initialize() {
  if (temporaryStorage) {
    console.error("No shared database is configured (Supabase DATABASE_URL or Turso), so sign-ins will not persist across Vercel instances.");
  } else {
    console.log(`Database: ${databaseSettings.kind} (${databaseSettings.source})`);
  }
  db = createDatabase(databaseSettings);
  if (db.kind === "postgres") {
    await ensurePostgresSchema();
  } else {
    await db.executeMultiple("PRAGMA foreign_keys = ON");
    await db.executeMultiple(schema);
    await upgradeSqliteSchema();
  }
  await db.executeMultiple(`
    INSERT INTO submission_history (assignment_id, user_id, content, submitted_at)
    SELECT submissions.assignment_id, submissions.user_id, submissions.content, submissions.submitted_at
    FROM submissions
    WHERE NOT EXISTS (
      SELECT 1 FROM submission_history
      WHERE submission_history.assignment_id = submissions.assignment_id
        AND submission_history.user_id = submissions.user_id
    )
  `);
  for (const student of await db.prepare("SELECT id FROM users WHERE role = 'student' AND (qr_token IS NULL OR qr_token = '')").all()) {
    await db.prepare("UPDATE users SET qr_token = ? WHERE id = ?").run(
      crypto.randomBytes(24).toString("base64url"),
      student.id
    );
  }
  await ensureDemoAccounts();
}

const postgresSchemaVersion = crypto.createHash("sha256").update(postgresSchema).digest("hex").slice(0, 16);

// Every new Vercel instance starts here, and several often start together after a deploy. Skip the
// table setup when the database already has this schema version, and otherwise let one instance at
// a time apply it, so instances do not compete for table locks.
async function ensurePostgresSchema() {
  const marker = await db.prepare("SELECT to_regclass('public.app_schema') IS NOT NULL AS present").get();
  if (marker.present && (await db.prepare("SELECT version FROM app_schema").get())?.version === postgresSchemaVersion) {
    return;
  }
  await db.transaction(async () => {
    await db.prepare("SELECT pg_advisory_xact_lock(482113)").get();
    await db.executeMultiple(`
      ${postgresSchema}
      CREATE TABLE IF NOT EXISTS app_schema (version TEXT NOT NULL);
      ALTER TABLE app_schema ENABLE ROW LEVEL SECURITY;
      DELETE FROM app_schema;
      INSERT INTO app_schema (version) VALUES ('${postgresSchemaVersion}');
    `);
  });
}

// Brings SQLite databases created by older versions of the app up to the current schema.
// PostgreSQL databases are always created from the current schema.
async function upgradeSqliteSchema() {
  const userColumns = await tableColumnNames("users");
  if (!userColumns.has("facilitator_slot")) {
    await db.executeMultiple("ALTER TABLE users ADD COLUMN facilitator_slot TEXT");
  }
  await db.executeMultiple(staffingMigration);
  if (!userColumns.has("program")) {
    await db.executeMultiple("ALTER TABLE users ADD COLUMN program TEXT NOT NULL DEFAULT 'CWTS'");
  }
  if (!(await tableColumnNames("stored_files")).has("content")) {
    await db.executeMultiple("ALTER TABLE stored_files ADD COLUMN content BLOB");
  }
  const assignmentColumns = await tableColumnNames("assignments");
  if (!assignmentColumns.has("open_date")) {
    await db.executeMultiple("ALTER TABLE assignments ADD COLUMN open_date TEXT");
  }
  if (!assignmentColumns.has("section_id")) {
    await db.executeMultiple("ALTER TABLE assignments ADD COLUMN section_id INTEGER REFERENCES sections(id)");
  }
  if (!assignmentColumns.has("archived_at")) {
    await db.executeMultiple("ALTER TABLE assignments ADD COLUMN archived_at TEXT");
  }
  const scheduleColumns = await tableColumnNames("session_schedules");
  if (!scheduleColumns.has("program")) {
    await db.executeMultiple(`
      ALTER TABLE session_schedules RENAME TO session_schedules_legacy;
      CREATE TABLE session_schedules (
        session_date TEXT NOT NULL,
        program TEXT NOT NULL,
        check_in_start TEXT NOT NULL,
        on_time_until TEXT NOT NULL,
        check_out_start TEXT NOT NULL,
        check_out_end TEXT NOT NULL,
        PRIMARY KEY (session_date, program)
      );
      INSERT INTO session_schedules
        (session_date, program, check_in_start, on_time_until, check_out_start, check_out_end)
      SELECT session_date, 'CWTS', check_in_start, on_time_until, check_out_start, check_out_end
      FROM session_schedules_legacy;
      INSERT INTO session_schedules
        (session_date, program, check_in_start, on_time_until, check_out_start, check_out_end)
      SELECT session_date, 'LTS', check_in_start, on_time_until, check_out_start, check_out_end
      FROM session_schedules_legacy;
      DROP TABLE session_schedules_legacy;
    `);
  }
  if (!userColumns.has("qr_token")) {
    await db.executeMultiple("ALTER TABLE users ADD COLUMN qr_token TEXT");
  }
  if (!userColumns.has("student_number")) {
    await db.executeMultiple("ALTER TABLE users ADD COLUMN student_number TEXT");
  }
  for (const [column, type] of [["last_name", "TEXT"], ["first_name", "TEXT"], ["middle_name", "TEXT"], ["name_suffix", "TEXT"], ["course", "TEXT"], ["year_level", "INTEGER"], ["category", "TEXT"]]) {
    if (!userColumns.has(column)) await db.executeMultiple(`ALTER TABLE users ADD COLUMN ${column} ${type}`);
  }
  await db.executeMultiple("CREATE UNIQUE INDEX IF NOT EXISTS users_student_number ON users (student_number)");
  await allowCustomProgramsInSqlite();
  const attendanceColumns = await tableColumnNames("attendance");
  if (!attendanceColumns.has("semester")) {
    await db.executeMultiple("ALTER TABLE attendance ADD COLUMN semester INTEGER NOT NULL DEFAULT 1 CHECK (semester IN (1, 2))");
    const secondSemesterStart = addCalendarMonths(firstSemesterStartDate, 6);
    const secondSemesterEnd = shiftDate(addCalendarMonths(secondSemesterStart, 6), -1);
    await db.executeMultiple(`
      UPDATE attendance
      SET semester = CASE
        WHEN session_date >= '${secondSemesterStart}' AND session_date <= '${secondSemesterEnd}' THEN 2
        ELSE 1
      END
    `);
  }
  if (!attendanceColumns.has("voided_at")) {
    await db.executeMultiple("ALTER TABLE attendance ADD COLUMN voided_at TEXT");
  }
  if (!attendanceColumns.has("voided_by_user_id")) {
    await db.executeMultiple("ALTER TABLE attendance ADD COLUMN voided_by_user_id INTEGER REFERENCES users(id)");
  }
}

// Older installations use one of two fixed lists. Remove only those exact CHECK clauses
// without rebuilding the referenced users table or changing any attendance records.
async function allowCustomProgramsInSqlite() {
  const rules = [" CHECK (program IN ('CWTS', 'LTS'))", " CHECK (program IN ('CWTS', 'LTS', 'ROTC'))"];
  const tables = await db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'session_schedules')").all();
  if (!tables.some(({ sql }) => rules.some((rule) => sql.includes(rule)))) return;
  const version = Number((await db.prepare("PRAGMA schema_version").get()).schema_version);
  try {
    await db.executeMultiple(`
      PRAGMA writable_schema = ON;
      UPDATE sqlite_master SET sql = replace(replace(sql,
        ' CHECK (program IN (''CWTS'', ''LTS''))', ''),
        ' CHECK (program IN (''CWTS'', ''LTS'', ''ROTC''))', '')
        WHERE type = 'table' AND name IN ('users', 'session_schedules');
      PRAGMA schema_version = ${version + 1};
      PRAGMA writable_schema = OFF;
    `);
  } finally {
    await db.executeMultiple("PRAGMA writable_schema = OFF");
  }
  if ((await db.prepare("PRAGMA integrity_check").get())?.integrity_check !== "ok") {
    throw new Error("Database integrity check failed after the program list migration.");
  }
}

let readyPromise;
function ready() {
  readyPromise ||= initialize().catch((error) => {
    // Let the next request retry, for example after a brief database outage.
    readyPromise = null;
    throw error;
  });
  return readyPromise;
}

if (require.main === module) {
  ready().then(() => {
    app.listen(port, (error) => {
      if (error) {
        console.error(`Unable to listen on port ${port}:`, error.message);
        process.exitCode = 1;
        return;
      }
      console.log(`NSTP Attendance running at http://localhost:${port} (${timeZone})`);
    });
  }).catch((error) => {
    console.error("Unable to start NSTP Attendance:", error);
    process.exitCode = 1;
  });
}

module.exports = { app, ready };
