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

test("facilitators keep a profile that students in their section can see", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nstp-facilitator-profile-"));
  const app = await startApp(dataDir, "2026-12-14T02:00:00Z");
  try {
    const setup = client(app.baseUrl);
    assert.equal((await setup("POST", "/api/setup", { email: "admin@school.edu", lastName: "Admin", firstName: "Test", password: "Password123!" })).status, 200);
    const admin = await signIn(app.baseUrl, "admin@school.edu");
    assert.equal((await admin("POST", "/api/sections", { name: "Section A" })).status, 201);
    assert.equal((await admin("POST", "/api/sections", { name: "Section B" })).status, 201);
    const sections = (await admin("GET", "/api/sections")).data;
    const sectionA = sections.find((section) => section.name === "Section A").id;
    const sectionB = sections.find((section) => section.name === "Section B").id;
    const account = (email, role, sectionId, firstName) => admin("POST", "/api/users", {
      lastName: "Test", firstName, email, password: "Password123!", role, program: "CWTS", sectionId
    });
    assert.equal((await account("fe@school.edu", "facilitator", sectionA, "Fe")).status, 201);
    assert.equal((await account("gil@school.edu", "facilitator", sectionB, "Gil")).status, 201);
    assert.equal((await account("ana@school.edu", "student", sectionA, "Ana")).status, 201);
    assert.equal((await account("ben@school.edu", "student", sectionB, "Ben")).status, 201);

    const fe = await signIn(app.baseUrl, "fe@school.edu");
    const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
    const form = new FormData();
    form.append("bio", "Hi! I am your NSTP facilitator.");
    form.append("contact", "Messenger: Fe Test");
    form.append("availability", "Saturdays after the session");
    form.append("photo", new Blob([png], { type: "image/png" }), "fe.png");
    assert.equal((await fe("PUT", "/api/facilitator-profile", form)).status, 200);

    const fake = new FormData();
    fake.append("photo", new Blob(["not an image"], { type: "image/png" }), "fake.png");
    assert.equal((await fe("PUT", "/api/facilitator-profile", fake)).status, 400);
    const pdf = new FormData();
    pdf.append("photo", new Blob(["%PDF-1.4\n"], { type: "application/pdf" }), "photo.pdf");
    assert.equal((await fe("PUT", "/api/facilitator-profile", pdf)).status, 400);
    assert.equal((await fe("PUT", "/api/facilitator-profile", { bio: "x".repeat(501) })).status, 400);

    // Ana (Section A) sees Fe, not Gil; Ben (Section B) sees Gil only.
    const ana = await signIn(app.baseUrl, "ana@school.edu");
    const anaView = (await ana("GET", "/api/facilitator-profiles")).data;
    assert.deepEqual(anaView.facilitators.map((person) => person.email), ["fe@school.edu"]);
    const feProfile = anaView.facilitators[0];
    assert.equal(feProfile.bio, "Hi! I am your NSTP facilitator.");
    assert.equal(feProfile.contact, "Messenger: Fe Test");
    assert.equal(feProfile.availability, "Saturdays after the session");
    assert.match(feProfile.photoUrl, /^\/api\/files\/\d+$/);
    assert.deepEqual((await ana("GET", feProfile.photoUrl)).bytes, png);

    const ben = await signIn(app.baseUrl, "ben@school.edu");
    assert.deepEqual((await ben("GET", "/api/facilitator-profiles")).data.facilitators.map((person) => person.email), ["gil@school.edu"]);
    assert.equal((await ben("GET", feProfile.photoUrl)).status, 403);

    assert.equal((await ana("PUT", "/api/facilitator-profile", { bio: "Not allowed" })).status, 403);
    assert.equal((await admin("GET", "/api/facilitator-profiles")).data.facilitators.filter((person) => person.email.endsWith("@school.edu")).length, 2);
    assert.equal((await admin("GET", feProfile.photoUrl)).status, 200);

    // Removing the photo deletes the stored file; text can be cleared.
    const clear = new FormData();
    clear.append("removePhoto", "1");
    assert.equal((await fe("PUT", "/api/facilitator-profile", clear)).status, 200);
    const cleared = (await ana("GET", "/api/facilitator-profiles")).data.facilitators[0];
    assert.equal(cleared.photoUrl, "");
    assert.equal(cleared.bio, "");
    assert.equal((await ana("GET", feProfile.photoUrl)).status, 404);
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
