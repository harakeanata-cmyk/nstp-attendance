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
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (method !== "GET" && !["/api/setup", "/api/login"].includes(route)) {
        headers["X-CSRF-Token"] = csrfToken;
      }
      const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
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
  let processOutput = "";
  const appProcess = spawn(process.execPath, ["server.js"], {
    cwd: appDirectory,
    env: {
      ...process.env,
      DATA_DIR: dataDirectory,
      PORT: String(port),
      ENABLE_DEMO_LOGIN: "false",
      NODE_ENV: "test",
      NSTP_TEST_NOW: "2026-12-04T23:45:00.000Z"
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
  const appPage = await fetch(baseUrl);
  assert.match(appPage.headers.get("cache-control") || "", /\bno-store\b/);
  const admin = createClient(baseUrl);
  const setup = await admin.request("/api/setup", {
    method: "POST",
    body: { idNumber: "test.admin", firstName: "Test", lastName: "Admin", password: "AdminPass123!" }
  });
  assert.equal(setup.status, 200, setup.data.error);
  const adminSession = await admin.request("/api/me");
  assert.equal(adminSession.data.user.fullName, "Test Admin");
  admin.setCsrfToken(adminSession.data.csrfToken);
  const setupLogin = createClient(baseUrl);
  const setupAdmin = await signIn(setupLogin, "test.admin", "AdminPass123!");
  assert.equal(setupAdmin.role, "admin");

  const sectionA = (await admin.request("/api/sections", {
    method: "POST", body: { name: "Section A" }
  })).data;
  const sectionB = (await admin.request("/api/sections", {
    method: "POST", body: { name: "Section B" }
  })).data;
  const signupClient = createClient(baseUrl);
  const signup = await signupClient.request("/api/signup", {
    method: "POST",
    body: {
      idNumber: "student.signup",
      firstName: "Kari-an",
      middleName: "M.",
      lastName: "O'Neil",
      suffix: "Jr.",
      password: "StudentPass123!",
      role: "admin"
    }
  });
  assert.equal(signup.status, 201, signup.data.error);
  const signupSession = await signupClient.request("/api/me");
  assert.equal(signupSession.status, 200, signupSession.data.error);
  assert.equal(signupSession.data.user.role, "student");
  assert.equal(signupSession.data.user.fullName, "Kari-an M. O'Neil Jr.");
  assert.equal(signupSession.data.user.sectionId, null);
  signupClient.setCsrfToken(signupSession.data.csrfToken);
  const duplicateSignup = await createClient(baseUrl).request("/api/signup", {
    method: "POST",
    body: {
      idNumber: "STUDENT.SIGNUP",
      firstName: "Another",
      lastName: "Student",
      password: "StudentPass123!"
    }
  });
  assert.equal(duplicateSignup.status, 409);

  const additionalAdmin = await admin.request("/api/users", {
    method: "POST",
    body: {
      idNumber: "test.admin2",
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
      body: { idNumber: "weekday.admin", firstName: "Weekday", lastName: "Admin", password: "AdminPass123!" }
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
        idNumber: "20231061",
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
    assert.equal(studentAccount.username, "20231061");
    const qrToken = studentAccount.qrToken;
    const checkIn = await admin.request("/api/attendance/scan", {
      method: "POST",
      body: { studentIdNumber: "20231061", action: "in" }
    });
    assert.equal(checkIn.status, 200, checkIn.data.error);
    assert.equal(checkIn.data.date, date);
    assert.equal(checkIn.data.studentNumber, "20231061");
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
        idNumber: "20231062",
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
      body: { studentIdNumber: "20231062", action: "out" }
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
        idNumber: "20231063",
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
      body: { studentIdNumber: "20231063", action: "in" }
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
  const additionalAdminUser = await signIn(additionalAdminClient, "test.admin2", "AdminPass123!");
  assert.equal(additionalAdminUser.role, "admin");

  const facilitator = (await admin.request("/api/users", {
    method: "POST",
    body: {
      idNumber: "test.facilitator",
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

  const studentA = (await admin.request("/api/users", {
    method: "POST",
    body: {
      idNumber: "test.studenta",
      lastName: "Student A",
      firstName: "Test",
      password: "StudentPass123!",
      role: "student",
      sectionId: sectionA.id
    }
  })).data;
  const studentB = (await admin.request("/api/users", {
    method: "POST",
    body: {
      idNumber: "test.studentb",
      lastName: "Student B",
      firstName: "Test",
      password: "StudentPass123!",
      role: "student",
      sectionId: sectionB.id
    }
  })).data;

  const facilitatorClient = createClient(baseUrl);
  const facilitatorSession = await signIn(facilitatorClient, "test.facilitator", "Facilitator123!");
  assert.equal(facilitatorSession.sectionId, sectionA.id);
  const unassignedSignups = await facilitatorClient.request("/api/unassigned-students");
  assert.equal(unassignedSignups.status, 200, unassignedSignups.data.error);
  assert.ok(unassignedSignups.data.students.some((user) => user.username === "student.signup"));
  const adminUnassignedSignups = await admin.request("/api/unassigned-students");
  assert.equal(adminUnassignedSignups.status, 403);
  const facilitatorRoster = await facilitatorClient.request("/api/users");
  assert.deepEqual(facilitatorRoster.data.map((user) => user.username), ["test.studenta"]);

  const facilitatorCreatedStudent = await facilitatorClient.request("/api/users", {
    method: "POST",
    body: {
      idNumber: "NSTP-003",
      lastName: "Sample",
      firstName: "Cameron",
      middleName: "M",
      suffix: "Jr.",
      password: "StudentPass123!",
      sectionId: sectionB.id
    }
  });
  assert.equal(facilitatorCreatedStudent.status, 201, facilitatorCreatedStudent.data.error);
  assert.equal(facilitatorCreatedStudent.data.username, "NSTP-003");
  assert.equal(facilitatorCreatedStudent.data.fullName, "Cameron M Sample Jr.");
  const duplicateId = await facilitatorClient.request("/api/users", {
    method: "POST",
    body: {
      idNumber: "nstp-003",
      lastName: "Another",
      firstName: "Student",
      password: "StudentPass123!"
    }
  });
  assert.equal(duplicateId.status, 409);
  const createdStudentClient = createClient(baseUrl);
  const createdStudentSession = await signIn(createdStudentClient, "nstp-003", "StudentPass123!");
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

  const assignment = await admin.request("/api/assignments", {
    method: "POST",
    body: { title: "Reflection", instructions: "Write a reflection.", dueDate: "" }
  });
  assert.equal(assignment.status, 201, assignment.data.error);
  const studentClient = createClient(baseUrl);
  const studentSession = await signIn(studentClient, "test.studenta", "StudentPass123!");
  const permission = await facilitatorClient.request("/api/scanner-permissions", {
    method: "POST", body: { studentId: studentA.id }
  });
  assert.equal(permission.status, 201, permission.data.error);
  const studentAfterGrant = await studentClient.request("/api/me");
  assert.equal(studentAfterGrant.data.user.canScan, true);
  const studentBClient = createClient(baseUrl);
  await signIn(studentBClient, "test.studentb", "StudentPass123!");
  const studentBAfterGrant = await studentBClient.request("/api/me");
  assert.equal(studentBAfterGrant.data.user.canScan, false);
  const studentCodes = await admin.request("/api/users");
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
  const checkIn = await facilitatorClient.request("/api/attendance/scan", {
    method: "POST", body: { qrToken: studentAQrToken, action: "in", semester: 2 }
  });
  assert.equal(checkIn.status, 200, checkIn.data.error);
  assert.equal(checkIn.data.semester, 2);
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
  const facilitatorVoid = await facilitatorClient.request(`/api/attendance/${studentA.id}/void`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(facilitatorVoid.status, 200, facilitatorVoid.data.error);
  assert.equal(facilitatorVoid.data.action, "VOID");
  const duplicateVoid = await studentClient.request(`/api/attendance/${studentA.id}/void`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(duplicateVoid.status, 409);
  const rescannedCheckIn = await studentClient.request("/api/attendance/scan", {
    method: "POST", body: { qrToken: studentAQrToken, action: "in" }
  });
  assert.equal(rescannedCheckIn.status, 200, rescannedCheckIn.data.error);
  const studentVoid = await studentClient.request(`/api/attendance/${studentA.id}/void`, {
    method: "POST", body: { date: sessionDate }
  });
  assert.equal(studentVoid.status, 200, studentVoid.data.error);

  const submission = await studentClient.request(`/api/assignments/${assignment.data.id}/submissions`, {
    method: "POST", body: { content: "My reflection response." }
  });
  assert.equal(submission.status, 200, submission.data.error);
  const studentAssignments = await studentClient.request("/api/assignments");
  assert.equal(studentAssignments.data[0].submission, "My reflection response.");
  const reviewedSubmissions = await admin.request(`/api/assignments/${assignment.data.id}/submissions`);
  assert.equal(reviewedSubmissions.data.length, 1);
  assert.equal(reviewedSubmissions.data[0].full_name, "Test Student A");
  assert.equal(reviewedSubmissions.data[0].username, "test.studenta");
  assert.equal(reviewedSubmissions.data[0].section_name, "Section A");

  const facilitatorAttendance = await facilitatorClient.request(`/api/attendance?date=${sessionDate}`);
  assert.equal(facilitatorAttendance.data.canVoidSection, true);
  assert.deepEqual(
    facilitatorAttendance.data.students.map((student) => student.username).sort(),
    ["NSTP-003", "test.studenta"]
  );
  const studentAttendance = await studentClient.request(`/api/attendance?date=${sessionDate}`);
  assert.equal(studentAttendance.data.canVoidSection, true);
  assert.deepEqual(studentAttendance.data.voidableStudents, []);
  assert.deepEqual(
    studentAttendance.data.students.map((student) => student.username),
    ["test.studenta"]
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
  assert.equal(secondSemesterReport.data.scheduledSaturdays, 26);
  const secondSemesterStudent = secondSemesterReport.data.students.find((student) => student.user_id === studentA.id);
  assert.equal(secondSemesterStudent.sessions_counted, 0);
  assert.equal(secondSemesterStudent.attendance_rate, null);
  const facilitatorSemester = await facilitatorClient.request("/api/attendance/semester");
  assert.equal(facilitatorSemester.data.students.length, 2);
  const studentSemester = await studentClient.request("/api/attendance/semester");
  assert.deepEqual(studentSemester.data.students.map((student) => student.user_id), [studentA.id]);
  const nextSessionAttendance = await admin.request("/api/attendance?date=2026-12-12");
  assert.equal(nextSessionAttendance.data.students.find((student) => student.user_id === studentA.id).absences, 1);
  assert.equal(studentSession.role, "student");
  assert.equal(studentB.role, "student");
  const assignedSignup = await facilitatorClient.request(
    `/api/unassigned-students/${signupSession.data.user.id}/section`,
    { method: "PATCH", body: { sectionId: sectionB.id } }
  );
  assert.equal(assignedSignup.status, 200, assignedSignup.data.error);
  const signupSessionAfterAssignment = await signupClient.request("/api/me");
  assert.equal(signupSessionAfterAssignment.data.user.sectionId, sectionA.id);
  assert.equal(signupSessionAfterAssignment.data.user.sectionName, "Section A");
  const unassignedSignupsAfterAssignment = await facilitatorClient.request("/api/unassigned-students");
  assert.ok(!unassignedSignupsAfterAssignment.data.students.some((user) => user.username === "student.signup"));
  for (const [role, client] of [
    ["admin", admin],
    ["facilitator", facilitatorClient],
    ["student", studentClient],
    ["new student account", createdStudentClient],
    ["self-registered student", signupClient]
  ]) {
    const logout = await client.request("/api/logout", { method: "POST" });
    assert.equal(logout.status, 200, `${role}: ${logout.data.error}`);
    const signedOutSession = await client.request("/api/me");
    assert.equal(signedOutSession.status, 401, `${role} session should be revoked`);
  }
});
