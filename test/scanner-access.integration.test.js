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

test("admins see and remove each section's student scanner; uploads take up to 5 files", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nstp-scanner-access-"));
  const app = await startApp(dataDir, "2026-12-15T02:00:00Z");
  try {
    const setup = client(app.baseUrl);
    assert.equal((await setup("POST", "/api/setup", { email: "admin@school.edu", lastName: "Admin", firstName: "Test", password: "Password123!" })).status, 200);
    const admin = await signIn(app.baseUrl, "admin@school.edu");
    assert.equal((await admin("POST", "/api/sections", { name: "Section A" })).status, 201);
    const sectionA = (await admin("GET", "/api/sections")).data.find((section) => section.name === "Section A").id;
    const account = (email, role, firstName) => admin("POST", "/api/users", {
      lastName: "Test", firstName, email, password: "Password123!", role, program: "CWTS", sectionId: sectionA
    });
    assert.equal((await account("fe@school.edu", "facilitator", "Fe")).status, 201);
    const ana = await account("ana@school.edu", "student", "Ana");
    assert.equal(ana.status, 201);
    const anaId = ana.data.id ?? ana.data.user?.id;

    const fe = await signIn(app.baseUrl, "fe@school.edu");
    assert.equal((await fe("POST", "/api/scanner-permissions", { studentId: anaId })).status, 201);

    // Facilitators and students cannot use the admin view.
    assert.equal((await fe("GET", "/api/scanner-permissions/all")).status, 403);
    assert.equal((await fe("DELETE", `/api/scanner-permissions/${sectionA}`)).status, 403);

    const overview = (await admin("GET", "/api/scanner-permissions/all")).data.sections.find((section) => section.id === sectionA);
    assert.equal(overview.permission.name, "Ana Test");
    assert.equal(overview.permission.email, "ana@school.edu");
    assert.equal(overview.permission.grantedBy, "Fe Test");
    assert.deepEqual(overview.facilitators, ["Fe Test"]);
    assert.equal(overview.students, 1);

    const student = await signIn(app.baseUrl, "ana@school.edu");
    assert.equal((await student("GET", "/api/me")).data.user.canScan, true);
    assert.equal((await student("GET", "/api/scanner-permissions/all")).status, 403);

    const removed = await admin("DELETE", `/api/scanner-permissions/${sectionA}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.data.student, "Ana Test");
    assert.equal((await admin("GET", "/api/scanner-permissions/all")).data.sections.find((section) => section.id === sectionA).permission, null);
    assert.equal((await student("GET", "/api/me")).data.user.canScan, false);
    assert.equal((await admin("DELETE", `/api/scanner-permissions/${sectionA}`)).status, 404);
    // The facilitator can grant access again afterwards.
    assert.equal((await fe("POST", "/api/scanner-permissions", { studentId: anaId })).status, 201);

    // One upload can carry up to 5 files; a 6th is refused.
    const pdf = Buffer.from("%PDF-1.4\n%%EOF\n");
    const excuse = (count, date) => {
      const form = new FormData();
      form.append("sessionDate", date);
      form.append("reason", "Sick with fever.");
      for (let index = 0; index < count; index += 1) {
        form.append("files", new Blob([pdf], { type: "application/pdf" }), `page-${index + 1}.pdf`);
      }
      return student("POST", "/api/excuses", form);
    };
    assert.equal((await excuse(6, "2026-12-12")).status, 400);
    assert.equal((await excuse(5, "2026-12-12")).status, 201);
    const letters = (await student("GET", "/api/excuses")).data;
    const list = Array.isArray(letters) ? letters : letters.requests || letters.excuses;
    assert.equal(list[0].files.length, 5);
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("a section has one primary and at most one distinct substitute", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nstp-staff-"));
  const app = await startApp(dataDir, "2026-12-15T02:00:00Z");
  try {
    const setup = client(app.baseUrl);
    const password = "Password123!";
    await setup("POST", "/api/setup", { email: "admin@school.edu", firstName: "Test", lastName: "Admin", password });
    const admin = await signIn(app.baseUrl, "admin@school.edu");
    await admin("POST", "/api/sections", { name: "Section A" });
    const sectionId = (await admin("GET", "/api/sections")).data.find((section) => section.name === "Section A").id;
    const create = (firstName, params = {}) => admin("POST", "/api/users", {
      firstName, lastName: "Test", email: `${firstName.toLowerCase()}@school.edu`, password, role: "facilitator", sectionId, ...params
    });
    assert.equal((await create("Ben", { facilitatorSlot: "substitute" })).status, 409);
    const primaryId = (await create("Ana")).data.id;
    assert.equal((await create("Ben")).status, 409);
    const substituteId = (await create("Ben", { facilitatorSlot: "substitute" })).data.id;
    assert.equal((await create("Cara", { facilitatorSlot: "substitute" })).status, 409);
    const third = (await create("Cara", { sectionId: null })).data.id;
    const studentId = (await create("Dana", { role: "student", program: "CWTS" })).data.id;
    const sub = await signIn(app.baseUrl, "ben@school.edu");
    const student = await signIn(app.baseUrl, "dana@school.edu");
    const profiles = async () => (await student("GET", "/api/facilitator-profiles")).data.facilitators.map((p) => [p.id, p.facilitatorSlot]);
    const expected = [[primaryId, "primary"], [substituteId, "substitute"]];
    assert.deepEqual(await profiles(), expected);
    const url = `/api/sections/${sectionId}/facilitators`;
    const pair = { primaryId, substituteId, expected };
    assert.equal((await sub("PUT", url, pair)).status, 403);
    assert.equal((await admin("PUT", url, { ...pair, substituteId: primaryId })).status, 400);
    assert.equal((await admin("PUT", url, { ...pair, primaryId: null })).status, 400);
    assert.equal((await admin("PUT", url, { ...pair, substituteId: studentId })).status, 409);
    assert.equal((await admin("PATCH", `/api/users/${third}`, { sectionId })).status, 409);
    assert.equal((await admin("PATCH", `/api/users/${third}/section`, { sectionId, facilitatorSlot: "substitute" })).status, 409);
    assert.equal((await admin("DELETE", `/api/users/${primaryId}`)).status, 409);
    assert.equal((await admin("PATCH", `/api/users/${primaryId}/section`, { sectionId: null })).status, 409);
    const imported = await admin("POST", "/api/attendance-sheets/import", {
      sheets: [{ section: "Section A", facilitators: ["Cara Test"], rows: [] }]
    });
    assert.equal(imported.data.sheets[0].facilitator.items[0].status, "problem");
    assert.deepEqual(await profiles(), expected);
    assert.equal((await sub("POST", "/api/scanner-permissions", { studentId })).status, 201);
    assert.equal((await admin("PUT", url, { expected, primaryId: substituteId, substituteId: primaryId })).status, 200);
    assert.deepEqual(await profiles(), [[substituteId, "primary"], [primaryId, "substitute"]]);
    assert.equal((await admin("PUT", url, pair)).status, 409);
    assert.equal((await admin("PUT", url, {
      expected: [[primaryId, "substitute"], [substituteId, "primary"]], primaryId, substituteId: null
    })).status, 200);
    assert.deepEqual(await profiles(), [[primaryId, "primary"]]);
    const sections = (await admin("GET", "/api/scanner-permissions/all")).data.sections;
    assert.equal(sections.find((section) => section.id === sectionId).permission, null);
    assert.deepEqual((await sub("GET", "/api/users")).data, []);
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
