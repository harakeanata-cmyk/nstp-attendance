const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { PNG } = require("pngjs");

const appDirectory = path.join(__dirname, "..");

async function findAvailablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function startFakeSmtp() {
  const messages = [];
  const server = net.createServer((socket) => {
    let buffer = "";
    let inMessage = false;
    let message = "";
    socket.write("220 test.local ESMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      while (buffer.includes("\r\n")) {
        const boundary = buffer.indexOf("\r\n");
        const line = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (inMessage) {
          if (line === ".") {
            inMessage = false;
            messages.push(message);
            message = "";
            socket.write("250 2.0.0 queued\r\n");
          } else {
            message += `${line}\n`;
          }
        } else if (/^(EHLO|HELO)\b/i.test(line)) {
          socket.write("250-test.local\r\n250 PIPELINING\r\n");
        } else if (/^DATA\b/i.test(line)) {
          inMessage = true;
          socket.write("354 continue\r\n");
        } else if (/^QUIT\b/i.test(line)) {
          socket.write("221 bye\r\n");
          socket.end();
        } else {
          socket.write("250 ok\r\n");
        }
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    port: server.address().port,
    messages,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  };
}

async function waitForApp(baseUrl, childProcess, getOutput) {
  const deadline = Date.now() + 15000;
  let lastError;
  while (Date.now() < deadline) {
    if (childProcess.exitCode !== null) {
      throw new Error(`App exited before it was ready.\n${getOutput()}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/setup`);
      if (response.ok) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`App did not become ready: ${lastError?.message || "request failed"}.\n${getOutput()}`);
}

function createClient(baseUrl) {
  let cookie = "";
  let csrfToken = "";
  return {
    async request(route, { method = "GET", body } = {}) {
      const headers = {};
      if (cookie) headers.Cookie = cookie;
      if (body !== undefined && !(body instanceof FormData)) headers["Content-Type"] = "application/json";
      if (method !== "GET" && !["/api/setup", "/api/login"].includes(route)) {
        headers["X-CSRF-Token"] = csrfToken;
      }
      const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers,
        body: body === undefined || body instanceof FormData ? body : JSON.stringify(body)
      });
      const setCookie = response.headers.get("set-cookie");
      if (setCookie) cookie = setCookie.split(";")[0];
      return { status: response.status, data: await response.json() };
    },
    async requestAsset(route) {
      const headers = {};
      if (cookie) headers.Cookie = cookie;
      const response = await fetch(`${baseUrl}${route}`, { headers });
      return {
        status: response.status,
        contentType: response.headers.get("content-type"),
        disposition: response.headers.get("content-disposition"),
        sniffing: response.headers.get("x-content-type-options"),
        body: await response.arrayBuffer()
      };
    },
    setCsrfToken(token) {
      csrfToken = token;
    }
  };
}

async function signIn(client, username, password) {
  const login = await client.request("/api/login", {
    method: "POST",
    body: { username, password }
  });
  assert.equal(login.status, 200, login.data.error);
  const session = await client.request("/api/me");
  assert.equal(session.status, 200, session.data.error);
  client.setCsrfToken(session.data.csrfToken);
  return session.data.user;
}

test("admin, facilitator, and student workflows share scoped attendance and submissions", async (t) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "nstp-workflows-"));
  const port = await findAvailablePort();
  const smtp = await startFakeSmtp();
  const baseUrl = `http://127.0.0.1:${port}`;
  let processOutput = "";
  const appProcess = spawn(process.execPath, ["server.js"], {
    cwd: appDirectory,
    env: {
      ...process.env,
      DATA_DIR: dataDirectory,
      PORT: String(port),
      ENABLE_DEMO_LOGIN: "false",
      NODE_ENV: "test",
      NSTP_TEST_NOW: "2026-12-04T23:45:00.000Z",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(smtp.port),
      MAIL_FROM: "attendance@nstp.edu",
      APP_BASE_URL: baseUrl
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  appProcess.stdout.on("data", (chunk) => { processOutput += chunk; });
  appProcess.stderr.on("data", (chunk) => { processOutput += chunk; });
  t.after(async () => {
    if (appProcess.exitCode === null) {
      await new Promise((resolve) => {
        appProcess.once("exit", resolve);
        appProcess.kill();
      });
    }
    await smtp.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  await waitForApp(baseUrl, appProcess, () => processOutput);
  const appPage = await fetch(baseUrl);
  assert.match(appPage.headers.get("cache-control") || "", /\bno-store\b/);
  const admin = createClient(baseUrl);
  const disabledSignup = await createClient(baseUrl).request("/api/signup", {
    method: "POST",
    body: { email: "student@nstp.edu", firstName: "Student", lastName: "Example", password: "StudentPass123!" }
  });
  assert.equal(disabledSignup.status, 200);
  assert.match(disabledSignup.data.message, /If a matching student account exists/);
  const invalidSetupLink = await createClient(baseUrl).request("/api/setup-password", {
    method: "POST",
    body: { token: "invalid-token", password: "AValidPassword123!" }
  });
  assert.equal(invalidSetupLink.status, 400);
  const invalidSetup = await createClient(baseUrl).request("/api/setup", {
    method: "POST",
    body: { email: "not-an-email", firstName: "Test", lastName: "Admin", password: "AdminPass123!" }
  });
  assert.equal(invalidSetup.status, 400);
  const setup = await admin.request("/api/setup", {
    method: "POST",
    body: { email: "ADMIN@NSTP.EDU", firstName: "Test", lastName: "Admin", password: "AdminPass123!" }
  });
  assert.equal(setup.status, 200, setup.data.error);
  const adminSession = await admin.request("/api/me");
  assert.equal(adminSession.data.user.fullName, "Test Admin");
  assert.equal(adminSession.data.user.username, "admin@nstp.edu");
  admin.setCsrfToken(adminSession.data.csrfToken);
  const setupLogin = createClient(baseUrl);
  const setupAdmin = await signIn(setupLogin, "ADMIN@NSTP.EDU", "AdminPass123!");
  assert.equal(setupAdmin.role, "admin");

  const sectionA = (await admin.request("/api/sections", {
    method: "POST", body: { name: "Section A" }
  })).data;
  const sectionB = (await admin.request("/api/sections", {
    method: "POST", body: { name: "Section B" }
  })).data;
  const institutionalStudent = await admin.request("/api/users", {
    method: "POST",
    body: {
      email: "Kari-an.Student@NSTP.EDU",
      firstName: "Kari-an",
      middleName: "M.",
      lastName: "O'Neil",
      suffix: "Jr.",
      password: "StudentPass123!",
      role: "student",
      sectionId: sectionB.id
    }
  });
  assert.equal(institutionalStudent.status, 201, institutionalStudent.data.error);
  assert.equal(institutionalStudent.data.username, "kari-an.student@nstp.edu");
  assert.equal(institutionalStudent.data.fullName, "Kari-an M. O'Neil Jr.");
  const institutionalStudentClient = createClient(baseUrl);
  const institutionalStudentSession = await signIn(institutionalStudentClient, "KARI-AN.STUDENT@NSTP.EDU", "StudentPass123!");
  assert.equal(institutionalStudentSession.role, "student");
  assert.equal(institutionalStudentSession.sectionId, sectionB.id);
  const duplicateEmail = await admin.request("/api/users", {
    method: "POST",
    body: {
      email: "KARI-AN.STUDENT@NSTP.EDU",
      firstName: "Another",
      lastName: "Student",
      password: "StudentPass123!",
      role: "student",
      sectionId: sectionB.id
    }
  });
  assert.equal(duplicateEmail.status, 409);

  const additionalAdmin = await admin.request("/api/users", {
    method: "POST",
    body: {
      email: "second.admin@nstp.edu",
      firstName: "Second",
      middleName: "A",
      lastName: "Admin",
      suffix: "III",
      password: "AdminPass123!",
      role: "admin"
    }
  });

  test("scanner records attendance and supports check-out on weekdays", async (t) => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "nstp-weekday-scanner-"));
    const port = await findAvailablePort();
    let processOutput = "";
    const appProcess = spawn(process.execPath, ["server.js"], {
      cwd: appDirectory,
      env: {
        ...process.env,
        DATA_DIR: dataDirectory,
        PORT: String(port),
        ENABLE_DEMO_LOGIN: "false",
        NODE_ENV: "test",
        NSTP_TEST_NOW: "2026-12-01T02:45:00.000Z"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    appProcess.stdout.on("data", (chunk) => { processOutput += chunk; });
    appProcess.stderr.on("data", (chunk) => { processOutput += chunk; });
    t.after(async () => {
      if (appProcess.exitCode === null) {
        await new Promise((resolve) => {
          appProcess.once("exit", resolve);
          appProcess.kill();
        });
      }
      fs.rmSync(dataDirectory, { recursive: true, force: true });
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    await waitForApp(baseUrl, appProcess, () => processOutput);
    const admin = createClient(baseUrl);
    const setup = await admin.request("/api/setup", {
      method: "POST",
      body: { email: "weekday.admin@nstp.edu", firstName: "Weekday", lastName: "Admin", password: "AdminPass123!" }
    });
    assert.equal(setup.status, 200, setup.data.error);
    const adminSession = await admin.request("/api/me");
    admin.setCsrfToken(adminSession.data.csrfToken);

    const section = await admin.request("/api/sections", {
      method: "POST",
      body: { name: "Weekday Section" }
    });
    const student = await admin.request("/api/users", {
      method: "POST",
      body: {
        email: "weekday.student@nstp.edu",
        firstName: "Weekday",
        lastName: "Student",
        password: "StudentPass123!",
        role: "student",
        sectionId: section.data.id
      }
    });
    assert.equal(student.status, 201, student.data.error);

    const date = "2026-12-01";
    const schedule = await admin.request("/api/session-schedule", {
      method: "PUT",
      body: {
        date,
        checkInStart: "07:30",
        onTimeUntil: "08:00",
        checkOutStart: "10:30",
        checkOutEnd: "11:00"
      }
    });
    assert.equal(schedule.status, 200, schedule.data.error);
    const codes = await admin.request("/api/users");
    const studentAccount = codes.data.find((user) => user.id === student.data.id);
    assert.equal(studentAccount.username, "weekday.student@nstp.edu");
    const qrToken = studentAccount.qrToken;
    const checkIn = await admin.request("/api/attendance/scan", {
      method: "POST",
      body: { studentIdNumber: "weekday.student@nstp.edu", action: "in" }
    });
    assert.equal(checkIn.status, 200, checkIn.data.error);
    assert.equal(checkIn.data.date, date);
    assert.equal(checkIn.data.studentNumber, "weekday.student@nstp.edu");
    assert.equal(checkIn.data.status, "late");

    const dailyAttendance = await admin.request(`/api/attendance?date=${date}`);
    assert.equal(dailyAttendance.status, 200, dailyAttendance.data.error);
    assert.equal(dailyAttendance.data.students[0].attendance, "late");
    assert.equal(dailyAttendance.data.students[0].semester, 1);
    const semesterMismatch = await admin.request("/api/attendance/scan", {
      method: "POST",
      body: { qrToken, action: "out", semester: 2 }
    });
    assert.equal(semesterMismatch.status, 409);
    const checkOut = await admin.request("/api/attendance/scan", {
      method: "POST",
      body: { qrToken, action: "out" }
    });
    assert.equal(checkOut.status, 200, checkOut.data.error);
    assert.equal(checkOut.data.date, date);

    const voided = await admin.request(`/api/attendance/${student.data.id}/void`, {
      method: "POST",
      body: { date }
    });
    assert.equal(voided.status, 200, voided.data.error);

    const outOnlyStudent = await admin.request("/api/users", {
      method: "POST",
      body: {
        email: "out.only@nstp.edu",
        firstName: "Out",
        lastName: "Only",
        password: "StudentPass123!",
        role: "student",
        sectionId: section.data.id
      }
    });
    assert.equal(outOnlyStudent.status, 201, outOnlyStudent.data.error);
    const outOnlyScan = await admin.request("/api/attendance/scan", {
      method: "POST",
      body: { studentIdNumber: "out.only@nstp.edu", action: "out" }
    });
    assert.equal(outOnlyScan.status, 200, outOnlyScan.data.error);
    assert.equal(outOnlyScan.data.status, "late");
    const outOnlyAttendance = await admin.request(`/api/attendance?date=${date}`);
    const outOnlyRecord = outOnlyAttendance.data.students.find((record) => record.user_id === outOnlyStudent.data.id);
    assert.equal(outOnlyRecord.attendance, "late");
    assert.equal(outOnlyRecord.check_in, null);
    assert.ok(outOnlyRecord.check_out);

    const noOutStudent = await admin.request("/api/users", {
      method: "POST",
      body: {
        email: "no.checkout@nstp.edu",
        firstName: "No",
        lastName: "Checkout",
        password: "StudentPass123!",
        role: "student",
        sectionId: section.data.id
      }
    });
    assert.equal(noOutStudent.status, 201, noOutStudent.data.error);
    const noOutCheckIn = await admin.request("/api/attendance/scan", {
      method: "POST",
      body: { studentIdNumber: "no.checkout@nstp.edu", action: "in" }
    });
    assert.equal(noOutCheckIn.status, 200, noOutCheckIn.data.error);
    const beforeCheckoutClose = await admin.request(`/api/attendance?date=${date}`);
    const beforeCloseRecord = beforeCheckoutClose.data.students.find((record) => record.user_id === noOutStudent.data.id);
    assert.equal(beforeCloseRecord.attendance, "late");

    const closedSchedule = await admin.request("/api/session-schedule", {
      method: "PUT",
      body: {
        date,
        checkInStart: "07:30",
        onTimeUntil: "08:00",
        checkOutStart: "10:30",
        checkOutEnd: "10:40"
      }
    });
    assert.equal(closedSchedule.status, 200, closedSchedule.data.error);
    const afterCheckoutClose = await admin.request(`/api/attendance?date=${date}`);
    const afterCloseRecord = afterCheckoutClose.data.students.find((record) => record.user_id === noOutStudent.data.id);
    assert.equal(afterCloseRecord.attendance, "time out");
    assert.equal(afterCloseRecord.attendanceMark, "late");
    assert.equal(afterCloseRecord.check_out, null);
  });
  assert.equal(additionalAdmin.status, 201, additionalAdmin.data.error);
  assert.equal(additionalAdmin.data.fullName, "Second A Admin III");
  const additionalAdminClient = createClient(baseUrl);
  const additionalAdminUser = await signIn(additionalAdminClient, "second.admin@nstp.edu", "AdminPass123!");
  assert.equal(additionalAdminUser.role, "admin");

  const facilitator = (await admin.request("/api/users", {
    method: "POST",
    body: {
      email: "test.facilitator@nstp.edu",
      firstName: "Test",
      lastName: "Facilitator",
      password: "Facilitator123!",
      role: "facilitator",
      sectionId: sectionB.id
    }
  })).data;
  const reassigned = await admin.request(`/api/users/${facilitator.id}/section`, {
    method: "PATCH", body: { sectionId: sectionA.id }
  });
  assert.equal(reassigned.status, 200, reassigned.data.error);
  const secondFacilitator = (await admin.request("/api/users", {
    method: "POST",
    body: {
      email: "other.facilitator@nstp.edu",
      firstName: "Other",
      lastName: "Facilitator",
      password: "Facilitator123!",
      role: "facilitator",
      sectionId: sectionB.id
    }
  })).data;

  const studentA = (await admin.request("/api/users", {
    method: "POST",
    body: {
      email: "test.studenta@nstp.edu",
      lastName: "Student A",
      firstName: "Test",
      password: "StudentPass123!",
      role: "student",
      sectionId: sectionA.id,
      program: "LTS"
    }
  })).data;
  const studentB = (await admin.request("/api/users", {
    method: "POST",
    body: {
      email: "test.studentb@nstp.edu",
      lastName: "Student B",
      firstName: "Test",
      password: "StudentPass123!",
      role: "student",
      sectionId: sectionB.id
    }
  })).data;

  const signupClient = createClient(baseUrl);
  const signupResponse = await signupClient.request("/api/signup", {
    method: "POST",
    body: { email: "TEST.STUDENTA@NSTP.EDU", firstName: "Test", lastName: "Student A" }
  });
  assert.equal(signupResponse.status, 200, signupResponse.data.error);
  assert.equal(smtp.messages.length, 1);
  assert.doesNotMatch(smtp.messages[0], /StudentPass123!/);
  const decodedEmail = smtp.messages[0].replace(/=\r?\n/g, "").replace(/=3D/g, "=");
  const setupLink = decodedEmail.match(/http:\/\/127\.0\.0\.1:\d+\/reset-password\?token=([A-Za-z0-9_-]+)/);
  assert.ok(setupLink, "setup email includes a single-use link");
  const setPassword = await signupClient.request("/api/setup-password", {
    method: "POST",
    body: { token: setupLink[1], password: "ChangedStudentPass123!" }
  });
  assert.equal(setPassword.status, 200, setPassword.data.error);
  const reusedSetupLink = await signupClient.request("/api/setup-password", {
    method: "POST",
    body: { token: setupLink[1], password: "AnotherStudentPass123!" }
  });
  assert.equal(reusedSetupLink.status, 400);

  const facilitatorClient = createClient(baseUrl);
  const facilitatorSession = await signIn(facilitatorClient, "test.facilitator@nstp.edu", "Facilitator123!");
  assert.equal(facilitatorSession.sectionId, sectionA.id);
  const secondFacilitatorClient = createClient(baseUrl);
  await signIn(secondFacilitatorClient, "other.facilitator@nstp.edu", "Facilitator123!");
  const facilitatorRoster = await facilitatorClient.request("/api/users");
  assert.deepEqual(facilitatorRoster.data.map((user) => user.username), ["test.studenta@nstp.edu"]);

  const facilitatorCreatedStudent = await facilitatorClient.request("/api/users", {
    method: "POST",
    body: {
      email: "Cameron.Sample@NSTP.EDU",
      lastName: "Sample",
      firstName: "Cameron",
      middleName: "M",
      suffix: "Jr.",
      password: "StudentPass123!",
      sectionId: sectionB.id
    }
  });
  assert.equal(facilitatorCreatedStudent.status, 201, facilitatorCreatedStudent.data.error);
  assert.equal(facilitatorCreatedStudent.data.username, "cameron.sample@nstp.edu");
  assert.equal(facilitatorCreatedStudent.data.fullName, "Cameron M Sample Jr.");
  const duplicateId = await facilitatorClient.request("/api/users", {
    method: "POST",
    body: {
      email: "CAMERON.SAMPLE@NSTP.EDU",
      lastName: "Another",
      firstName: "Student",
      password: "StudentPass123!"
    }
  });
  assert.equal(duplicateId.status, 409);
  const createdStudentClient = createClient(baseUrl);
  const createdStudentSession = await signIn(createdStudentClient, "cameron.sample@nstp.edu", "StudentPass123!");
  assert.equal(createdStudentSession.fullName, "Cameron M Sample Jr.");
  assert.equal(createdStudentSession.sectionId, sectionA.id);
  const newStudentQr = await createdStudentClient.requestAsset(`/api/qr/${createdStudentSession.id}`);
  assert.equal(newStudentQr.status, 200);
  assert.match(newStudentQr.contentType, /^image\/png/);

  const sessionDate = "2026-12-05";
  const scheduleUpdate = await admin.request("/api/session-schedule", {
    method: "PUT",
    body: {
      date: sessionDate,
      checkInStart: "07:30",
      onTimeUntil: "08:00",
      checkOutStart: "10:30",
      checkOutEnd: "11:00"
    }
  });
  assert.equal(scheduleUpdate.status, 200, scheduleUpdate.data.error);
  const facilitatorSchedule = await facilitatorClient.request(`/api/session-schedule?date=${sessionDate}`);
  assert.equal(facilitatorSchedule.data.checkOutEnd, "11:00");
  const ltsScheduleUpdate = await admin.request("/api/session-schedule", {
    method: "PUT",
    body: {
      date: sessionDate,
      program: "LTS",
      checkInStart: "07:50",
      onTimeUntil: "08:00",
      checkOutStart: "10:30",
      checkOutEnd: "11:00"
    }
  });
  assert.equal(ltsScheduleUpdate.status, 200, ltsScheduleUpdate.data.error);
  const ltsSchedule = await facilitatorClient.request(`/api/session-schedule?date=${sessionDate}&program=LTS`);
  assert.equal(ltsSchedule.data.checkInStart, "07:50");
  const ltsTooEarly = await facilitatorClient.request("/api/attendance/scan", {
    method: "POST",
    body: { studentIdNumber: "test.studenta@nstp.edu", action: "in" }
  });
  assert.equal(ltsTooEarly.status, 400);
  const ltsScheduleReset = await admin.request("/api/session-schedule", {
    method: "PUT",
    body: {
      date: sessionDate,
      program: "LTS",
      checkInStart: "07:30",
      onTimeUntil: "08:00",
      checkOutStart: "10:30",
      checkOutEnd: "11:00"
    }
  });
  assert.equal(ltsScheduleReset.status, 200);

  const assignmentFiles = new FormData();
  assignmentFiles.append("title", "Reflection");
  assignmentFiles.append("instructions", "Write a reflection.");
  assignmentFiles.append("openDate", "2026-12-01");
  assignmentFiles.append("dueDate", "2026-12-08");
  assignmentFiles.append("files", new Blob(["%PDF-1.4\nassignment prompt"], { type: "application/pdf" }), "prompt.pdf");
  const assignment = await admin.request("/api/assignments", {
    method: "POST",
    body: assignmentFiles
  });
  assert.equal(assignment.status, 201, assignment.data.error);
  const invalidDateRange = await admin.request("/api/assignments", {
    method: "POST",
    body: { title: "Bad dates", instructions: "Invalid range.", openDate: "2026-12-09", dueDate: "2026-12-08" }
  });
  assert.equal(invalidDateRange.status, 400);
  const invalidSignature = new FormData();
  invalidSignature.append("title", "Invalid attachment");
  invalidSignature.append("instructions", "This should fail.");
  invalidSignature.append("files", new Blob(["not a PDF"], { type: "application/pdf" }), "fake.pdf");
  const invalidFile = await admin.request("/api/assignments", { method: "POST", body: invalidSignature });
  assert.equal(invalidFile.status, 400);
  const tooManyFiles = new FormData();
  tooManyFiles.append("title", "Too many files");
  tooManyFiles.append("instructions", "This should fail.");
  for (let index = 0; index < 6; index += 1) {
    tooManyFiles.append("files", new Blob(["%PDF-1.4\nfile"], { type: "application/pdf" }), `file-${index}.pdf`);
  }
  const fileCountLimit = await admin.request("/api/assignments", { method: "POST", body: tooManyFiles });
  assert.equal(fileCountLimit.status, 400);
  const oversizedFile = new FormData();
  oversizedFile.append("title", "Oversized file");
  oversizedFile.append("instructions", "This should fail.");
  oversizedFile.append("files", new Blob([
    Buffer.from("%PDF-1.4\n"),
    Buffer.alloc(10 * 1024 * 1024)
  ], { type: "application/pdf" }), "oversized.pdf");
  const fileSizeLimit = await admin.request("/api/assignments", { method: "POST", body: oversizedFile });
  assert.equal(fileSizeLimit.status, 413);
  const studentClient = createClient(baseUrl);
  const studentSession = await signIn(studentClient, "test.studenta@nstp.edu", "ChangedStudentPass123!");
  const permission = await facilitatorClient.request("/api/scanner-permissions", {
    method: "POST", body: { studentId: studentA.id }
  });
  assert.equal(permission.status, 201, permission.data.error);
  const studentAfterGrant = await studentClient.request("/api/me");
  assert.equal(studentAfterGrant.data.user.canScan, true);
  const studentBClient = createClient(baseUrl);
  await signIn(studentBClient, "test.studentb@nstp.edu", "StudentPass123!");
  const studentBAfterGrant = await studentBClient.request("/api/me");
  assert.equal(studentBAfterGrant.data.user.canScan, false);
  const studentCodes = await admin.request("/api/users");
  assert.equal(studentCodes.data.find((user) => user.id === studentA.id).program, "LTS");
  const facilitatorReport = await facilitatorClient.request(`/api/users/${studentA.id}/report`);
  assert.equal(facilitatorReport.status, 200, facilitatorReport.data.error);
  assert.equal(facilitatorReport.data.student.program, "LTS");
  const outOfSectionReport = await facilitatorClient.request(`/api/users/${studentB.id}/report`);
  assert.equal(outOfSectionReport.status, 403);
  const studentReportForbidden = await studentClient.request(`/api/users/${studentA.id}/report`);
  assert.equal(studentReportForbidden.status, 403);
  const counts = async (client) => (await client.request("/api/navigation-counts")).data;
  assert.deepEqual(await counts(studentClient), { submissions: 1 });
  const assignmentListForStudent = await studentClient.request("/api/assignments");
  assert.equal(assignmentListForStudent.data[0].files.length, 1);
  const assignmentFile = await studentClient.requestAsset(assignmentListForStudent.data[0].files[0].url);
  assert.equal(assignmentFile.status, 200);
  assert.match(assignmentFile.contentType, /^application\/pdf/);
  const studentAQrToken = studentCodes.data.find((user) => user.id === studentA.id).qrToken;
  for (const route of [`/api/qr/${studentA.id}`, `/api/barcode/${studentA.id}`]) {
    const ownCode = await studentClient.requestAsset(route);
    assert.equal(ownCode.status, 200, route);
    assert.match(ownCode.contentType, /^image\/png/, route);
    assert.ok(ownCode.body.byteLength > 8, route);
    const image = PNG.sync.read(Buffer.from(ownCode.body));
    assert.deepEqual(Array.from(image.data.subarray(0, 4)), [255, 255, 255, 255], `${route} has an opaque white background`);
  }
  const ownWithoutScanPermission = await studentBClient.requestAsset(`/api/barcode/${studentB.id}`);
  assert.equal(ownWithoutScanPermission.status, 200);
  const studentOtherCode = await studentBClient.requestAsset(`/api/qr/${studentA.id}`);
  assert.equal(studentOtherCode.status, 403);
  const facilitatorSectionCode = await facilitatorClient.requestAsset(`/api/barcode/${studentA.id}`);
  assert.equal(facilitatorSectionCode.status, 200);
  const facilitatorOtherSectionCode = await facilitatorClient.requestAsset(`/api/qr/${studentB.id}`);
  assert.equal(facilitatorOtherSectionCode.status, 403);
  const adminCode = await admin.requestAsset(`/api/qr/${studentB.id}`);
  assert.equal(adminCode.status, 200);
  const scannerVoidAction = await studentClient.request("/api/attendance/scan", {
    method: "POST", body: { qrToken: studentAQrToken, action: "void" }
  });
  assert.equal(scannerVoidAction.status, 400);
  const unauthorizedVoid = await studentBClient.request(`/api/attendance/${studentA.id}/void`, {
    method: "POST"
  });
  assert.equal(unauthorizedVoid.status, 403);
  const outOfSectionVoid = await studentClient.request(`/api/attendance/${studentB.id}/void`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(outOfSectionVoid.status, 403);
  const outOfSectionVoidRequest = await studentClient.request(`/api/attendance/${studentB.id}/void-request`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(outOfSectionVoidRequest.status, 403);
  const checkIn = await facilitatorClient.request("/api/attendance/scan", {
    method: "POST", body: { qrToken: studentAQrToken, action: "in", semester: 2 }
  });
  assert.equal(checkIn.status, 200, checkIn.data.error);
  assert.equal(checkIn.data.studentId, studentA.id);
  assert.equal(checkIn.data.semester, 2);
  const voidRequest = await studentClient.request(`/api/attendance/${studentA.id}/void-request`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(voidRequest.status, 201, voidRequest.data.error);
  assert.equal(voidRequest.data.status, "pending");
  const duplicateVoidRequest = await studentClient.request(`/api/attendance/${studentA.id}/void-request`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(duplicateVoidRequest.status, 409);
  const otherStudentVoidRequest = await studentBClient.request(`/api/attendance/${studentA.id}/void-request`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(otherStudentVoidRequest.status, 403);
  const pendingStudentAttendance = await studentClient.request(`/api/attendance?date=${sessionDate}`);
  assert.equal(pendingStudentAttendance.data.canRequestVoid, true);
  assert.equal(pendingStudentAttendance.data.students[0].attendance, "present");
  assert.equal(pendingStudentAttendance.data.students[0].void_request_status, "pending");
  const pendingStaffAttendance = await facilitatorClient.request(`/api/attendance?date=${sessionDate}`);
  assert.equal(pendingStaffAttendance.data.voidRequests[0].id, voidRequest.data.id);
  assert.equal(pendingStaffAttendance.data.voidRequests[0].user_id, studentA.id);
  const semesterDuringSession = await admin.request("/api/attendance/semester?semester=2");
  assert.equal(semesterDuringSession.status, 200, `${JSON.stringify(semesterDuringSession.data)}\n${processOutput}`);
  const checkedInSemesterRow = semesterDuringSession.data.students.find((student) => student.user_id === studentA.id);
  assert.equal(checkedInSemesterRow.sessions_counted, 1, JSON.stringify(semesterDuringSession.data));
  assert.equal(checkedInSemesterRow.present, 1);
  assert.equal(checkedInSemesterRow.attendance_rate, 100);
  assert.equal(semesterDuringSession.data.outsideTermSessions, 1);
  const firstSemesterDuringSession = await admin.request("/api/attendance/semester?semester=1");
  const firstSemesterStudent = firstSemesterDuringSession.data.students.find((student) => student.user_id === studentA.id);
  assert.equal(firstSemesterStudent.present, 0);
  const unauthorizedVoidReview = await studentClient.request(`/api/attendance/void-requests/${voidRequest.data.id}`, {
    method: "PATCH", body: { status: "approved" }
  });
  assert.equal(unauthorizedVoidReview.status, 403);
  const approvedVoidRequest = await facilitatorClient.request(`/api/attendance/void-requests/${voidRequest.data.id}`, {
    method: "PATCH", body: { status: "approved" }
  });
  assert.equal(approvedVoidRequest.status, 200, approvedVoidRequest.data.error);
  const approvedStudentAttendance = await studentClient.request(`/api/attendance?date=${sessionDate}`);
  assert.equal(approvedStudentAttendance.data.students[0].attendance, "voided");
  const duplicateVoid = await studentClient.request(`/api/attendance/${studentA.id}/void`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(duplicateVoid.status, 403);
  const rescannedCheckIn = await studentClient.request("/api/attendance/scan", {
    method: "POST", body: { qrToken: studentAQrToken, action: "in" }
  });
  assert.equal(rescannedCheckIn.status, 200, rescannedCheckIn.data.error);
  const rejectedVoidRequest = await studentClient.request(`/api/attendance/${studentA.id}/void-request`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(rejectedVoidRequest.status, 201, rejectedVoidRequest.data.error);
  const rejectedVoidReview = await facilitatorClient.request(`/api/attendance/void-requests/${rejectedVoidRequest.data.id}`, {
    method: "PATCH", body: { status: "rejected" }
  });
  assert.equal(rejectedVoidReview.status, 200, rejectedVoidReview.data.error);
  const rejectedStudentAttendance = await studentClient.request(`/api/attendance?date=${sessionDate}`);
  assert.equal(rejectedStudentAttendance.data.students[0].attendance, "present");
  assert.equal(rejectedStudentAttendance.data.students[0].void_request_status, "rejected");
  const studentVoid = await studentClient.request(`/api/attendance/${studentA.id}/void`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(studentVoid.status, 403);
  const facilitatorResvoid = await facilitatorClient.request(`/api/attendance/${studentA.id}/void`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(facilitatorResvoid.status, 200, facilitatorResvoid.data.error);
  const classmate = studentCodes.data.find((user) => user.username === "cameron.sample@nstp.edu");
  assert.ok(classmate);
  const classmateScan = await studentClient.request("/api/attendance/scan", {
    method: "POST", body: { qrToken: classmate.qrToken, action: "in", semester: 2 }
  });
  assert.equal(classmateScan.status, 200, classmateScan.data.error);
  assert.equal(classmateScan.data.studentId, classmate.id);
  const classmateReport = await facilitatorClient.request(`/api/users/${classmate.id}/report`);
  assert.equal(classmateReport.status, 200, classmateReport.data.error);
  const classmateSessionRecord = classmateReport.data.records.find((record) => record.session_date === sessionDate);
  assert.equal(classmateSessionRecord.semester, 2);
  assert.equal(classmateSessionRecord.status, "present");
  assert.equal(classmateSessionRecord.lates, 0);
  assert.equal(classmateSessionRecord.absences, 0);
  const classmateVoidRequest = await studentClient.request(`/api/attendance/${classmate.id}/void-request`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(classmateVoidRequest.status, 201, classmateVoidRequest.data.error);
  const classmateAttendance = await studentClient.request(`/api/attendance?date=${sessionDate}`);
  const classmateSectionRow = classmateAttendance.data.sectionAttendance.find((student) => student.user_id === classmate.id);
  assert.equal(classmateSectionRow.void_request_status, "pending");
  assert.equal(classmateSectionRow.attendance, "present");
  const facilitatorClassmateAttendance = await facilitatorClient.request(`/api/attendance?date=${sessionDate}`);
  const facilitatorClassmateRow = facilitatorClassmateAttendance.data.students.find((student) => student.user_id === classmate.id);
  assert.equal(facilitatorClassmateRow.void_request_status, "pending");
  const facilitatorClassmateRequest = facilitatorClassmateAttendance.data.voidRequests.find((request) => request.id === classmateVoidRequest.data.id);
  assert.equal(facilitatorClassmateRequest.full_name, classmate.full_name);
  assert.equal(facilitatorClassmateRequest.requested_by_name, "Test Student A");
  assert.equal(facilitatorClassmateRequest.requested_by_username, "test.studenta@nstp.edu");

  const firstSubmission = new FormData();
  firstSubmission.append("content", "My first reflection response.");
  firstSubmission.append("files", new Blob(["%PDF-1.4\nstudent attachment"], { type: "application/pdf" }), "work.pdf");
  const submission = await studentClient.request(`/api/assignments/${assignment.data.id}/submissions`, {
    method: "POST", body: firstSubmission
  });
  assert.equal(submission.status, 200, submission.data.error);
  assert.deepEqual(await counts(studentClient), { submissions: 0 });
  const revisedSubmission = await studentClient.request(`/api/assignments/${assignment.data.id}/submissions`, {
    method: "POST", body: { content: "My reflection response." }
  });
  assert.equal(revisedSubmission.status, 200, revisedSubmission.data.error);
  const studentAssignments = await studentClient.request("/api/assignments");
  assert.equal(studentAssignments.data[0].submission, "My reflection response.");
  assert.equal(studentAssignments.data[0].submissionFiles.length, 0);
  const submissionHistory = await studentClient.request(`/api/assignments/${assignment.data.id}/history`);
  assert.equal(submissionHistory.status, 200);
  assert.equal(submissionHistory.data.length, 2);
  assert.equal(submissionHistory.data[0].files.length, 1);
  const submissionFile = await studentClient.requestAsset(submissionHistory.data[0].files[0].url);
  assert.equal(submissionFile.status, 200);
  const otherStudentSubmissionFile = await studentBClient.requestAsset(submissionHistory.data[0].files[0].url);
  assert.equal(otherStudentSubmissionFile.status, 403);
  const reviewedSubmissions = await admin.request(`/api/assignments/${assignment.data.id}/submissions`);
  assert.equal(reviewedSubmissions.data.length, 2);
  assert.equal(reviewedSubmissions.data[0].full_name, "Test Student A");
  assert.equal(reviewedSubmissions.data[0].username, "test.studenta@nstp.edu");
  assert.equal(reviewedSubmissions.data[0].section_name, "Section A");

  const activityForm = new FormData();
  activityForm.append("title", "Section A activity");
  activityForm.append("instructions", "Complete this activity for Section A.");
  activityForm.append("files", new Blob(["%PDF-1.4\nactivity prompt"], { type: "application/pdf" }), "activity.pdf");
  const activity = await facilitatorClient.request("/api/assignments", {
    method: "POST",
    body: activityForm
  });
  assert.equal(activity.status, 201, activity.data.error);
  const facilitatorAssignments = await facilitatorClient.request("/api/assignments");
  assert.ok(facilitatorAssignments.data.some((item) => item.id === activity.data.id && item.section_name === "Section A"));
  const activityFileUrl = facilitatorAssignments.data.find((item) => item.id === activity.data.id).files[0].url;
  assert.equal((await studentClient.requestAsset(activityFileUrl)).status, 200);
  assert.equal((await studentBClient.requestAsset(activityFileUrl)).status, 403);
  const studentAActivities = await studentClient.request("/api/assignments");
  const sectionActivity = studentAActivities.data.find((item) => item.id === activity.data.id);
  const globalAssignment = studentAActivities.data.find((item) => item.id === assignment.data.id);
  assert.ok(sectionActivity);
  assert.ok(globalAssignment);
  assert.equal(sectionActivity.is_activity, 1);
  assert.equal(globalAssignment.is_activity, 0);
  assert.deepEqual(await counts(studentClient), { submissions: 1 });
  assert.deepEqual(await counts(studentBClient), { submissions: 1 }); // Only the global assignment.
  const studentBActivities = await studentBClient.request("/api/assignments");
  assert.ok(!studentBActivities.data.some((item) => item.id === activity.data.id));
  assert.ok(studentBActivities.data.some((item) => item.id === assignment.data.id));
  const outOfSectionSubmissionForm = new FormData();
  outOfSectionSubmissionForm.append("content", "This should not be accepted.");
  const outOfSectionSubmission = await studentBClient.request(`/api/assignments/${activity.data.id}/submissions`, {
    method: "POST",
    body: outOfSectionSubmissionForm
  });
  assert.equal(outOfSectionSubmission.status, 404);
  const outOfSectionHistory = await studentBClient.request(`/api/assignments/${activity.data.id}/history`);
  assert.equal(outOfSectionHistory.status, 404);
  const activitySubmission = await studentClient.request(`/api/assignments/${activity.data.id}/submissions`, {
    method: "POST",
    body: { content: "Completed the Section A activity." }
  });
  assert.equal(activitySubmission.status, 200, activitySubmission.data.error);
  const activityReviews = await facilitatorClient.request(`/api/assignments/${activity.data.id}/submissions`);
  assert.equal(activityReviews.status, 200);
  assert.equal(activityReviews.data.length, 1);
  assert.equal(activityReviews.data[0].full_name, "Test Student A");
  const otherSectionReview = await secondFacilitatorClient.request(`/api/assignments/${activity.data.id}/submissions`);
  assert.equal(otherSectionReview.status, 403);

  const excuseLetter = new FormData();
  excuseLetter.append("sessionDate", sessionDate);
  excuseLetter.append("reason", "I was ill.");
  excuseLetter.append("files", new Blob(["%PDF-1.4\nmedical note"], { type: "application/pdf" }), "excuse.pdf");
  const excuse = await studentClient.request("/api/excuses", { method: "POST", body: excuseLetter });
  assert.equal(excuse.status, 201, excuse.data.error);
  await t.test("navigation counts include only actionable items in the user's scope", async () => {
    assert.deepEqual(await counts(admin), { letters: 1, transfer: 0 });
    assert.deepEqual(await counts(facilitatorClient), { letters: 1 });
    assert.deepEqual(await counts(secondFacilitatorClient), { letters: 0 });
    assert.deepEqual(await counts(studentClient), { submissions: 0 });
  });
  const facilitatorExcuses = await facilitatorClient.request("/api/excuses");
  assert.equal(facilitatorExcuses.data.length, 1);
  const excuseFile = await facilitatorClient.requestAsset(facilitatorExcuses.data[0].files[0].url);
  assert.equal(excuseFile.status, 200);
  await t.test("new and edited letters follow Session times and the student's program", async () => {
    const date = "2026-11-28";
    const holiday = "2026-04-04"; // Black Saturday
    const calendarDay = async (value) => (await studentClient.request(`/api/session-calendar?date=${value}`)).data.day;
    const setOff = async (value, noSession, reason = "") => {
      const response = await admin.request("/api/session-calendar", { method: "PUT", body: { date: value, noSession, reason } });
      assert.equal(response.status, 200, response.data.error);
    };
    const editRoute = `/api/excuses/${excuse.data.id}`;
    const letter = new FormData();
    letter.set("reason", "Rescheduled");
    letter.set("files", excuseLetter.get("files"));
    const blocked = async (value, message) => {
      letter.set("sessionDate", value);
      for (const [route, method] of [["/api/excuses", "POST"], [editRoute, "PUT"]]) {
        const response = await studentClient.request(route, { method, body: letter });
        assert.equal(response.status, 400);
        assert.match(response.data.error, message);
      }
    };
    await blocked("2026-12-04", /Saturday/);
    await blocked("2026-12-12", /on or before today/);
    await blocked(holiday, /Black Saturday/);
    const saved = await admin.request("/api/session-schedule", { method: "PUT", body: {
      date, program: "LTS", checkInStart: "07:15", onTimeUntil: "08:00", checkOutStart: "10:30", checkOutEnd: "11:45"
    } });
    assert.equal(saved.status, 200, saved.data.error);
    const day = await calendarDay(date);
    assert.equal(day.program, "LTS");
    assert.equal(day.schedule.checkInStart, "07:15");
    assert.equal(day.schedule.checkOutEnd, "11:45");
    await setOff(date, true, "School event");
    assert.equal((await calendarDay(date)).session, false);
    await blocked(date, /School event/);
    assert.equal((await studentClient.request("/api/excuses")).data[0].session_date, sessionDate);
    await setOff(date, false);
    assert.equal((await calendarDay(date)).session, true);
    await setOff(holiday, false);
    assert.equal((await calendarDay(holiday)).source, "held");
    letter.set("sessionDate", holiday);
    letter.delete("files");
    assert.equal((await studentClient.request(editRoute, { method: "PUT", body: letter })).status, 200);
    await setOff(holiday, true);
    assert.equal((await studentClient.request(editRoute, { method: "PUT", body: letter })).status, 400);
    letter.set("sessionDate", sessionDate);
    letter.set("reason", excuseLetter.get("reason"));
    assert.equal((await studentClient.request(editRoute, { method: "PUT", body: letter })).status, 200);
  });
  await t.test("only the owner can edit a pending excuse letter and must retain a valid attachment", async () => {
    const route = `/api/excuses/${excuse.data.id}`;
    const edit = new FormData();
    edit.set("sessionDate", sessionDate);
    edit.set("reason", "Corrected reason");
    edit.set("removeFile", facilitatorExcuses.data[0].files[0].id);
    assert.equal((await studentBClient.request(route, { method: "PUT", body: edit })).status, 409);
    assert.equal((await studentClient.request(route, { method: "PUT", body: edit })).status, 400);
    edit.set("files", new Blob(["%PDF-1.4\nupdated"], { type: "application/pdf" }), "new.pdf");
    assert.equal((await studentClient.request(route, { method: "PUT", body: edit })).status, 200);
    const latest = (await facilitatorClient.request("/api/excuses")).data[0];
    assert.equal(latest.reason, "Corrected reason");
    assert.deepEqual(latest.files.map((file) => file.name), ["new.pdf"]);
    assert.equal((await secondFacilitatorClient.requestAsset(latest.files[0].url)).status, 403);
  });
  const approvedExcuse = await facilitatorClient.request(`/api/excuses/${excuse.data.id}`, {
    method: "PATCH", body: { status: "approved" }
  });
  assert.equal(approvedExcuse.status, 200, approvedExcuse.data.error);
  assert.deepEqual(await counts(facilitatorClient), { letters: 0 });
  assert.deepEqual(await counts(admin), { letters: 0, transfer: 0 });
  const studentExcuses = await studentClient.request("/api/excuses");
  assert.equal(studentExcuses.data[0].status, "approved");
  assert.equal(studentExcuses.data[0].reviewer_name, "Test Facilitator");
  assert.equal((await studentClient.request(`/api/excuses/${excuse.data.id}`, { method: "PUT", body: excuseLetter })).status, 409);
  const duplicateExcuse = await studentClient.request("/api/excuses", { method: "POST", body: excuseLetter });
  assert.equal(duplicateExcuse.status, 409);

  const rejectedLetter = new FormData();
  rejectedLetter.append("sessionDate", "2026-11-28");
  rejectedLetter.append("reason", "Another reason.");
  rejectedLetter.append("files", new Blob(["Date,Reason\nSaturday,Illness"]), "note.csv");
  const rejectedExcuse = await studentClient.request("/api/excuses", { method: "POST", body: rejectedLetter });
  assert.equal(rejectedExcuse.status, 201);
  const rejectDecision = await facilitatorClient.request(`/api/excuses/${rejectedExcuse.data.id}`, {
    method: "PATCH", body: { status: "rejected" }
  });
  assert.equal(rejectDecision.status, 200, rejectDecision.data.error);

  const facilitatorAttendance = await facilitatorClient.request(`/api/attendance?date=${sessionDate}`);
  assert.equal(facilitatorAttendance.data.canVoidSection, true);
  assert.deepEqual(
    facilitatorAttendance.data.students.map((student) => student.username).sort(),
    ["cameron.sample@nstp.edu", "test.studenta@nstp.edu"]
  );
  const studentAttendance = await studentClient.request(`/api/attendance?date=${sessionDate}`);
  assert.equal(studentAttendance.data.canVoidSection, false);
  assert.ok(Array.isArray(studentAttendance.data.sectionAttendance));
  assert.deepEqual(
    studentAttendance.data.students.map((student) => student.username),
    ["test.studenta@nstp.edu"]
  );
  const adminAttendance = await admin.request(`/api/attendance?date=${sessionDate}`);
  assert.equal(adminAttendance.data.canVoidSection, true);
  assert.equal(adminAttendance.data.students.length, 4);
  const voidedStudent = adminAttendance.data.students.find((student) => student.user_id === studentA.id);
  assert.equal(voidedStudent.attendance, "voided");
  const semesterReport = await admin.request("/api/attendance/semester");
  assert.equal(semesterReport.data.startDate, "2026-06-22");
  assert.equal(semesterReport.data.endDate, "2026-12-21");
  assert.equal(semesterReport.data.scheduledSaturdays, 26);
  const voidedSemesterRow = semesterReport.data.students.find((student) => student.user_id === studentA.id);
  assert.equal(voidedSemesterRow.sessions_counted, 0);
  assert.equal(voidedSemesterRow.absences, 0);
  const secondSemesterReport = await admin.request("/api/attendance/semester?semester=2");
  assert.equal(secondSemesterReport.status, 200, secondSemesterReport.data.error);
  assert.equal(secondSemesterReport.data.startDate, "2026-12-22");
  assert.equal(secondSemesterReport.data.endDate, "2027-06-21");
  // Black Saturday (Mar 27), Labor Day (May 1), and Independence Day (Jun 12) fall on Saturdays in 2027.
  assert.equal(secondSemesterReport.data.scheduledSaturdays, 23);
  assert.deepEqual(secondSemesterReport.data.noSessionDates.map((item) => item.date), ["2027-03-27", "2027-05-01", "2027-06-12"]);
  assert.equal(semesterReport.data.schoolYear, 2026);
  const nextSchoolYear = await admin.request("/api/attendance/semester?semester=1&schoolYear=2027");
  assert.equal(nextSchoolYear.status, 200, nextSchoolYear.data.error);
  assert.equal(nextSchoolYear.data.startDate, "2027-06-22");
  assert.equal(nextSchoolYear.data.endDate, "2027-12-21");
  assert.equal(nextSchoolYear.data.schoolYearLabel, "2027–2028");
  assert.ok(nextSchoolYear.data.students.every((student) => student.sessions_counted === 0 && student.absences === 0));
  const nextYearAnalytics = await admin.request("/api/analytics?semester=2&schoolYear=2027");
  assert.equal(nextYearAnalytics.data.startDate, "2027-12-22");
  assert.equal(nextYearAnalytics.data.sessions.length, 0);
  const secondSemesterStudent = secondSemesterReport.data.students.find((student) => student.user_id === studentA.id);
  assert.equal(secondSemesterStudent.sessions_counted, 0);
  assert.equal(secondSemesterStudent.attendance_rate, null);
  const facilitatorSemester = await facilitatorClient.request("/api/attendance/semester");
  assert.equal(facilitatorSemester.data.students.length, 2);
  const studentSemester = await studentClient.request("/api/attendance/semester");
  assert.deepEqual(studentSemester.data.students.map((student) => student.user_id), [studentA.id]);
  // Looking ahead to next Saturday counts only sessions that have already happened, so choosing a
  // later date never adds absences (today's session is still in progress).
  const nextSessionAttendance = await admin.request("/api/attendance?date=2026-12-12");
  const todayAttendance = await admin.request(`/api/attendance?date=${sessionDate}`);
  assert.equal(nextSessionAttendance.data.students.find((student) => student.user_id === studentA.id).absences,
    todayAttendance.data.students.find((student) => student.user_id === studentA.id).absences);
  assert.equal(nextSessionAttendance.data.students.find((student) => student.user_id === studentA.id).dropped, false);
  assert.equal(studentSession.role, "student");
  assert.equal(studentB.role, "student");

  const mobileStudent = (await admin.request("/api/users", {
    method: "POST",
    body: {
      email: "mobile.student@nstp.edu", firstName: "Mobile", lastName: "Student",
      password: "StudentPass123!", role: "student", sectionId: sectionA.id
    }
  })).data;
  const mobileCode = (await admin.request("/api/users")).data
    .find((user) => user.id === mobileStudent.id).qrToken;
  const mobileLogin = await fetch(`${baseUrl}/api/mobile/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin@nstp.edu", password: "AdminPass123!" })
  });
  assert.equal(mobileLogin.status, 200);
  const { token } = await mobileLogin.json();
  assert.ok(token);
  const mobileRequest = async (route, method = "GET", body) => {
    const response = await fetch(`${baseUrl}${route}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() };
  };
  const mobileRoster = await mobileRequest("/api/mobile/bootstrap");
  assert.equal(mobileRoster.status, 200);
  assert.equal(mobileRoster.data.students.find((student) => student.id === mobileStudent.id).qrToken, mobileCode);
  const event = {
    eventId: "a65c1f12-793c-4a22-9ca8-4b669690cd01", code: mobileCode,
    action: "IN", semester: 1, capturedUtc: "2026-12-04T23:45:00.000Z"
  };
  const synced = await mobileRequest("/api/mobile/attendance/sync", "POST", { events: [event] });
  assert.equal(synced.status, 200);
  assert.equal(synced.data.results[0].result, "accepted");
  const retried = await mobileRequest("/api/mobile/attendance/sync", "POST", { events: [event] });
  assert.deepEqual(retried.data.results[0], synced.data.results[0]);
  const reusedId = await mobileRequest("/api/mobile/attendance/sync", "POST", {
    events: [{ ...event, code: "different-code" }]
  });
  assert.equal(reusedId.data.results[0].result, "rejected");
  const duplicateScan = await mobileRequest("/api/mobile/attendance/sync", "POST", {
    events: [{ ...event, eventId: "a65c1f12-793c-4a22-9ca8-4b669690cd02" }]
  });
  assert.equal(duplicateScan.data.results[0].result, "rejected");
  const recorded = await admin.request("/api/attendance?date=2026-12-05");
  assert.equal(recorded.data.students.find((student) => student.user_id === mobileStudent.id).check_in, "07:45:00");
  const mobileLogout = await mobileRequest("/api/mobile/logout", "POST");
  assert.equal(mobileLogout.status, 200);
  assert.equal((await mobileRequest("/api/mobile/bootstrap")).status, 401);

  await t.test("calendar exports enforce dates, roles and section scope", async () => {
    const range = "/api/attendance/export?start=2026-12-05&end=2026-12-05";
    assert.equal((await studentClient.request(range)).status, 403);
    const daily = await admin.request(range);
    assert.equal(daily.status, 200);
    assert.ok(daily.data.records.some((row) => row.user_id === mobileStudent.id && row.check_in === "07:45:00"));
    const monthly = await facilitatorClient.request("/api/attendance/export?start=2026-12-01&end=2026-12-31");
    assert.ok(monthly.data.students.length);
    assert.ok(monthly.data.students.every((row) => row.section_name === "Section A"));
    assert.ok(monthly.data.records.every((row) => row.user_id !== studentB.id));
    assert.equal((await admin.request("/api/attendance/export?start=2024-01-01&end=2024-12-31")).status, 200);
    assert.equal((await admin.request("/api/attendance/export?start=2026-02-29&end=2026-03-01")).status, 400);
    assert.equal((await admin.request("/api/attendance/export?start=2026-12-01&end=2026-11-30")).status, 400);
    assert.equal((await admin.request("/api/attendance/export?start=2024-01-01&end=2025-01-01")).status, 400);
  });

  await t.test("staff update attachments and students keep files across revisions", async () => {
    const url = `/api/assignments/${activity.data.id}`;
    const edit = new FormData();
    edit.set("title", "Revised activity");
    edit.set("instructions", "Read the new prompt.");
    edit.set("removeFile", sectionActivity.files[0].id);
    edit.set("files", new Blob(["invalid"], { type: "application/pdf" }), "bad.pdf");
    assert.equal((await facilitatorClient.request(url, { method: "PATCH", body: edit })).status, 400);
    assert.equal((await studentClient.requestAsset(activityFileUrl)).status, 200);
    edit.set("files", new Blob(["%PDF-1.4\nnew prompt"], { type: "application/pdf" }), "new-prompt.pdf");
    assert.equal((await secondFacilitatorClient.request(url, { method: "PATCH", body: edit })).status, 403);
    assert.equal((await facilitatorClient.request(url, { method: "PATCH", body: edit })).status, 200);
    const updated = (await studentClient.request("/api/assignments")).data.find((item) => item.id === activity.data.id);
    assert.deepEqual(updated.files.map((file) => file.name), ["new-prompt.pdf"]);
    const revise = new FormData();
    revise.set("content", "Revision");
    revise.set("files", new Blob(["%PDF-1.4\nmy work"], { type: "application/pdf" }), "revision.pdf");
    assert.equal((await studentClient.request(url + "/submissions", { method: "POST", body: revise })).status, 200);
    const history = async () => (await studentClient.request(url + "/history")).data;
    const lastFile = (await history()).at(-1).files[0];
    revise.delete("files");
    revise.set("keepFile", updated.files[0].id);
    assert.equal((await studentClient.request(url + "/submissions", { method: "POST", body: revise })).status, 400);
    revise.set("keepFile", lastFile.id);
    assert.equal((await studentClient.request(url + "/submissions", { method: "POST", body: revise })).status, 200);
    const copies = (await history()).slice(-2).map((row) => row.files[0]);
    assert.notEqual(copies[0].id, copies[1].id);
    assert.equal(copies[1].name, "revision.pdf");
    assert.equal((await studentClient.requestAsset(lastFile.url)).status, 200);
  });

  await t.test("mixed attachments download unchanged and all five can be kept on revision", async () => {
    const { createZip } = require("../nas-archive");
    const workbook = createZip([{ name: "xl/workbook.xml", content: "<workbook/>" }]);
    const form = new FormData();
    form.set("title", "Course files");
    form.set("instructions", "Return the worksheet.");
    form.set("files", new Blob([]), "empty.docx");
    assert.equal((await facilitatorClient.request("/api/assignments", { method: "POST", body: form })).status, 400);
    form.set("files", new Blob([workbook], { type: "application/octet-stream" }), "Peña.XLSX");
    const created = await facilitatorClient.request("/api/assignments", { method: "POST", body: form });
    assert.equal(created.status, 201, created.data.error);
    const assignment = (await studentClient.request("/api/assignments")).data.find((row) => row.id === created.data.id);
    const [sheet] = assignment.files;
    assert.equal(sheet.name, "Peña.XLSX");
    const asset = await studentClient.requestAsset(sheet.url);
    assert.deepEqual(Buffer.from(asset.body), workbook);
    assert.equal(asset.contentType, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    assert.match(asset.disposition, /^attachment;/);
    assert.equal((await studentBClient.requestAsset(sheet.url)).status, 403);
    const response = new FormData();
    response.set("content", "See my files.");
    const names = ["grades.xls", "notes.docx", "slides.pptx", "work.zip", "custom.project"];
    for (const name of names) response.append("files", new Blob([name], { type: "text/html" }), name);
    const route = `/api/assignments/${assignment.id}`;
    const history = async () => (await studentClient.request(route + "/history")).data.at(-1).files;
    assert.equal((await studentClient.request(route + "/submissions", { method: "POST", body: response })).status, 200);
    const files = await history();
    const other = await facilitatorClient.requestAsset(files.at(-1).url);
    assert.equal(other.contentType, "application/octet-stream");
    assert.equal(other.sniffing, "nosniff");
    assert.match(other.disposition, /^attachment;/);
    assert.equal(Buffer.from(other.body).toString(), names.at(-1));
    response.delete("files");
    for (const file of files) response.append("keepFile", file.id);
    assert.equal((await studentClient.request(route + "/submissions", { method: "POST", body: response })).status, 200);
    assert.deepEqual((await history()).map((file) => file.name), names);
    const photo = new FormData();
    photo.set("photo", new Blob([workbook]), "profile.xlsx");
    assert.equal((await facilitatorClient.request("/api/facilitator-profile", { method: "PUT", body: photo })).status, 400);
  });

  await t.test("custom programs work across rosters, schedules, transfers and reports", async () => {
    const create = { method: "POST", body: { code: "new", name: "New program" } };
    assert.equal((await facilitatorClient.request("/api/programs", create)).status, 403);
    assert.equal((await admin.request("/api/programs", create)).status, 201);
    assert.equal((await admin.request("/api/programs", create)).status, 409);
    assert.ok((await studentClient.request("/api/programs")).data.some((program) => program.code === "NEW"));
    const schedule = await admin.request("/api/session-schedule", { method: "PUT", body: {
      date: sessionDate, program: "NEW", checkInStart: "07:30", onTimeUntil: "08:00", checkOutStart: "10:30", checkOutEnd: "11:00"
    } });
    assert.equal(schedule.status, 200, schedule.data.error);
    assert.equal((await admin.request(`/api/attendance?date=${sessionDate}`)).data.schedules.NEW.checkOutEnd, "11:00");
    const transfer = await createdStudentClient.request("/api/program-transfers", { method: "POST", body: { toProgram: "NEW", reason: "Moving programs" } });
    assert.equal(transfer.status, 201, transfer.data.error);
    const review = await admin.request(`/api/program-transfers/${transfer.data.id}`, { method: "PATCH", body: { status: "approved", remarks: "Enrollment confirmed" } });
    assert.equal(review.status, 200, review.data.error);
    const mine = (await createdStudentClient.request("/api/program-transfers")).data;
    assert.equal(mine.program, "NEW");
    assert.equal(mine.requests[0].remarks, "Enrollment confirmed");
    assert.ok((await admin.request("/api/analytics")).data.sections.some((section) => section.programCounts.NEW === 1));
  });

  for (const [role, client] of [
    ["admin", admin],
    ["facilitator", facilitatorClient],
    ["student", studentClient],
    ["new student account", createdStudentClient],
    ["institutional email student", institutionalStudentClient]
  ]) {
    const logout = await client.request("/api/logout", { method: "POST" });
    assert.equal(logout.status, 200, `${role}: ${logout.data.error}`);
    const signedOutSession = await client.request("/api/me");
    assert.equal(signedOutSession.status, 401, `${role} session should be revoked`);
  }
});
