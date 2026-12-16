const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const appDirectory = path.join(__dirname, "..");

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// Starts the app on a fresh database with a fixed clock, so the two-week window can be tested.
async function startApp(dataDir, now) {
  const port = await freePort();
  let output = "";
  const child = spawn(process.execPath, ["server.js"], {
    cwd: appDirectory,
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, NODE_ENV: "test", NSTP_TEST_NOW: now, DATABASE_URL: "", POSTGRES_URL: "" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`App exited early.\n${output}`);
    try {
      if ((await fetch(`${baseUrl}/api/setup`)).ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once("exit", resolve);
    child.kill();
  });
  return { baseUrl, stop };
}

function client(baseUrl) {
  let cookie = "";
  let csrf = "";
  return async (method, url, body) => {
    const multipart = body instanceof FormData;
    const response = await fetch(baseUrl + url, {
      method,
      headers: { ...(multipart ? {} : { "content-type": "application/json" }), cookie, ...(csrf ? { "x-csrf-token": csrf } : {}) },
      body: multipart ? body : body ? JSON.stringify(body) : undefined
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    if (!(response.headers.get("content-type") || "").includes("json")) {
      return { status: response.status, data: null, bytes: Buffer.from(await response.arrayBuffer()) };
    }
    const data = await response.json().catch(() => null);
    if (data?.csrfToken) csrf = data.csrfToken;
    return { status: response.status, data };
  };
}

async function signIn(baseUrl, username) {
  const call = client(baseUrl);
  assert.equal((await call("POST", "/api/login", { username, password: "Password123!" })).status, 200);
  await call("GET", "/api/me");
  return call;
}

test("students can request a program transfer only within two weeks of enrollment", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nstp-transfer-"));
  let app = await startApp(dataDir, "2026-12-10T02:00:00Z");
  try {
    const setup = client(app.baseUrl);
    assert.equal((await setup("POST", "/api/setup", { email: "admin@school.edu", lastName: "Admin", firstName: "Test", password: "Password123!" })).status, 200);
    const admin = await signIn(app.baseUrl, "admin@school.edu");
    const sectionId = (await admin("GET", "/api/sections")).data[0].id;
    const created = await admin("POST", "/api/users", {
      lastName: "Cruz", firstName: "Ana", email: "ana@school.edu", password: "Password123!",
      role: "student", program: "CWTS", category: "Sports", sectionId
    });
    assert.equal(created.status, 201);

    const student = await signIn(app.baseUrl, "ana@school.edu");
    const window = (await student("GET", "/api/program-transfers")).data;
    assert.equal(window.enrolledDate, "2026-12-10");
    assert.equal(window.lastDate, "2026-12-24");
    assert.equal(window.open, true);

    assert.equal((await student("POST", "/api/program-transfers", { toProgram: "CWTS", reason: "Same program" })).status, 400);
    const first = await student("POST", "/api/program-transfers", { toProgram: "LTS", reason: "I want to teach reading." });
    assert.equal(first.status, 201);
    assert.equal((await student("POST", "/api/program-transfers", { toProgram: "ROTC", reason: "A second request" })).status, 409);
    assert.equal((await student("PATCH", `/api/program-transfers/${first.data.id}`, { status: "approved" })).status, 403);

    // Only admins review transfers; facilitators cannot see or review them.
    assert.equal((await admin("POST", "/api/users", {
      lastName: "Reyes", firstName: "Fe", email: "fe@school.edu", password: "Password123!", role: "facilitator", facilitatorSlot: "substitute", sectionId
    })).status, 201);
    const facilitator = await signIn(app.baseUrl, "fe@school.edu");
    assert.equal((await facilitator("GET", "/api/program-transfers")).status, 403);
    assert.equal((await facilitator("PATCH", `/api/program-transfers/${first.data.id}`, { status: "approved" })).status, 403);

    assert.deepEqual((await admin("GET", "/api/navigation-counts")).data, { letters: 0, transfer: 1 });
    assert.deepEqual((await facilitator("GET", "/api/navigation-counts")).data, { letters: 0 });
    const approved = await admin("PATCH", `/api/program-transfers/${first.data.id}`, { status: "approved", note: "OK" });
    assert.equal(approved.status, 200);
    assert.deepEqual((await admin("GET", "/api/navigation-counts")).data, { letters: 0, transfer: 0 });
    assert.equal(approved.data.program, "LTS");
    assert.equal(approved.data.categoryCleared, "Sports");
    const after = (await student("GET", "/api/program-transfers")).data;
    assert.equal(after.program, "LTS");
    assert.equal(after.category, "");

    // A request sent in time can still be reviewed after the window closes. This one carries a supporting file.
    const fake = new FormData();
    fake.append("toProgram", "ROTC");
    fake.append("reason", "Wrong file type.");
    fake.append("files", new Blob(["not a pdf"], { type: "application/pdf" }), "fake.pdf");
    assert.equal((await student("POST", "/api/program-transfers", fake)).status, 400);

    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    const form = new FormData();
    form.append("toProgram", "ROTC");
    form.append("reason", "Sent on the last day.");
    form.append("files", new Blob([pdf], { type: "application/pdf" }), "medical-certificate.pdf");
    form.append("files", new Blob(["Student,Section"]), "roster.csv");
    const late = await student("POST", "/api/program-transfers", form);
    assert.equal(late.status, 201);
    assert.equal(late.data.files, 2);

    const mine = (await student("GET", "/api/program-transfers")).data.requests.find((item) => item.id === late.data.id);
    assert.equal(mine.files.length, 2);
    assert.equal(mine.files[0].name, "medical-certificate.pdf");
    const reviewList = (await admin("GET", "/api/program-transfers")).data.requests.find((item) => item.id === late.data.id);
    assert.equal(reviewList.files.length, 2);
    assert.equal((await admin("GET", mine.files[1].url)).bytes.toString(), "Student,Section");
    const fileUrl = mine.files[0].url;
    assert.deepEqual((await student("GET", fileUrl)).bytes, pdf);
    assert.equal((await admin("GET", fileUrl)).status, 200);
    assert.equal((await facilitator("GET", fileUrl)).status, 403);
    await app.stop();

    app = await startApp(dataDir, "2026-12-25T03:00:00Z");
    const studentLater = await signIn(app.baseUrl, "ana@school.edu");
    const closed = (await studentLater("GET", "/api/program-transfers")).data;
    assert.equal(closed.open, false);
    const refused = await studentLater("POST", "/api/program-transfers", { toProgram: "CWTS", reason: "Too late to ask." });
    assert.equal(refused.status, 409);
    assert.match(refused.data.error, /within 14 days of enrollment/);

    const adminLater = await signIn(app.baseUrl, "admin@school.edu");
    assert.equal((await adminLater("PATCH", `/api/program-transfers/${late.data.id}`, { status: "rejected" })).status, 200);
    const cancelled = await studentLater("POST", `/api/program-transfers/${late.data.id}/cancel`);
    assert.equal(cancelled.status, 409);
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
