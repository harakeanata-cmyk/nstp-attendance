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

// Starts the app on a fresh database with a fixed clock, so the clock can be tested.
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

test("a saved school ID number cannot be edited or removed", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nstp-school-id-"));
  const app = await startApp(dataDir, "2026-12-11T02:00:00Z");
  try {
    const setup = client(app.baseUrl);
    assert.equal((await setup("POST", "/api/setup", { email: "admin@school.edu", lastName: "Admin", firstName: "Test", password: "Password123!" })).status, 200);
    const admin = await signIn(app.baseUrl, "admin@school.edu");
    const sectionId = (await admin("GET", "/api/sections")).data[0].id;
    const student = { lastName: "Cruz", firstName: "Ana", email: "ana@school.edu", password: "Password123!", role: "student", program: "CWTS", sectionId };
    const withoutId = await admin("POST", "/api/users", student);
    assert.equal(withoutId.status, 201);
    const withId = await admin("POST", "/api/users", { ...student, firstName: "Ben", email: "ben@school.edu", studentNumber: "2026-0001" });
    assert.equal(withId.status, 201);
    const anaId = withoutId.data.id ?? withoutId.data.user?.id;
    const benId = withId.data.id ?? withId.data.user?.id;
    assert.ok(anaId && benId, "created users return their id");

    // A missing ID number can be added once.
    assert.equal((await admin("PATCH", `/api/users/${anaId}/student-number`, { studentNumber: "" })).status, 400);
    assert.equal((await admin("PATCH", `/api/users/${anaId}/student-number`, { studentNumber: "2026-0002" })).status, 200);

    // After that, nobody can change or remove it.
    for (const id of [anaId, benId]) {
      const changed = await admin("PATCH", `/api/users/${id}/student-number`, { studentNumber: "9999" });
      assert.equal(changed.status, 409);
      assert.match(changed.data.error, /cannot be edited or removed/);
      assert.equal((await admin("PATCH", `/api/users/${id}/student-number`, { studentNumber: "" })).status, 409);
    }
    const edit = { lastName: "Cruz", firstName: "Ben", email: "ben@school.edu", role: "student", program: "CWTS", sectionId };
    assert.equal((await admin("PATCH", `/api/users/${benId}`, { ...edit, studentNumber: "9999" })).status, 409);
    assert.equal((await admin("PATCH", `/api/users/${benId}`, { ...edit, studentNumber: "" })).status, 409);
    assert.equal((await admin("PATCH", `/api/users/${benId}`, { ...edit, role: "facilitator" })).status, 409);
    // Other details can still be edited; the ID number stays.
    assert.equal((await admin("PATCH", `/api/users/${benId}`, { ...edit, firstName: "Benjamin" })).status, 200);
    assert.equal((await admin("PATCH", `/api/users/${benId}`, { ...edit, studentNumber: "2026-0001" })).status, 200);
    const users = (await admin("GET", "/api/users")).data;
    const list = Array.isArray(users) ? users : users.users;
    assert.equal(list.find((user) => user.id === benId).student_number, "2026-0001");
    assert.equal(list.find((user) => user.id === anaId).student_number, "2026-0002");
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
