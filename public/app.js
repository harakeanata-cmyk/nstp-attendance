const appRoot = document.getElementById("app");
let skipUnloadConfirmation = false;
const state = {
  user: null,
  csrfToken: "",
  timeZone: "Asia/Manila",
  today: "",
  sessionDate: "",
  activeView: "overview",
  scanner: null,
  demoAccountsAvailable: {},
  demoSessionRole: ""
};

window.addEventListener("beforeunload", (event) => {
  if (skipUnloadConfirmation) return;
  event.preventDefault();
  event.returnValue = "Are you sure you want to reload the page?";
});

function reloadApp() {
  skipUnloadConfirmation = true;
  window.location.reload();
}

const icons = {
  overview: "◫",
  attendance: "◷",
  scanner: "▦",
  schedule: "◷",
  permissions: "⚿",
  roster: "♙",
  sections: "▤",
  assignments: "▧"
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

async function request(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && typeof options.body !== "string") {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(options.body);
  }
  if (options.method && options.method !== "GET" && state.csrfToken) {
    headers["X-CSRF-Token"] = state.csrfToken;
  }
  const response = await fetch(url, { ...options, headers, credentials: "same-origin" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const failure = new Error(data.error || "Request failed. Please try again.");
    failure.status = response.status;
    if (response.status === 401 && state.user) {
      state.user = null;
      state.csrfToken = "";
      renderLogin();
    }
    throw failure;
  }
  return data;
}

function errorText(error) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function cameraErrorText(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError" ||
      /permission denied|not allowed/i.test(message)) {
    return "Camera access was denied. Allow camera permission for this site, then try again.";
  }
  if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError" ||
      /no camera|camera.*not found/i.test(message)) {
    return "No camera was found. Connect a camera or use manual code entry.";
  }
  if (error?.name === "NotReadableError" || error?.name === "TrackStartError" ||
      /could not start video source|device in use/i.test(message)) {
    return "The camera could not start. Close other apps using it and try again.";
  }
  if (!window.isSecureContext) {
    return "Camera access requires HTTPS or localhost. Open this site on localhost or enable HTTPS.";
  }
  return `Unable to start camera: ${message}`;
}

function localDateFrom(date, zone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function displayDate(date) {
  if (!date) return "—";
  return new Intl.DateTimeFormat("en", {
    timeZone: "UTC", month: "short", day: "numeric", year: "numeric"
  }).format(new Date(`${date}T12:00:00Z`));
}

function displayTime(time) {
  if (!time) return "—";
  const [hours, minutes] = time.split(":").map(Number);
  const suffix = hours >= 12 ? "PM" : "AM";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function attendanceBadgeClass(student) {
  if (student.dropped) return "dropped";
  return student.attendance === "time out" ? "time-out" :
    student.attendance === "voided" ? "voided" :
    student.attendance === "not yet" ? "not-yet" :
    student.attendance === "not enrolled" ? "not-enrolled" : student.attendance;
}

function renderStartupError(error) {
  appRoot.innerHTML = `<section class="auth-wrap"><div class="auth-card"><div class="brand-mark">NSTP</div><h1>Attendance portal</h1><p>${escapeHtml(errorText(error))}</p><button class="btn btn-primary" onclick="reloadApp()">Try again</button></div></section>`;
}

async function boot() {
  try {
    const setup = await request("/api/setup");
    state.demoAccountsAvailable = setup.demoAccountsAvailable || {};
    if (setup.setupRequired) return renderSetup();
    const navigation = performance.getEntriesByType("navigation")[0];
    if (navigation && navigation.type === "back_forward") {
      await requireLoginAfterHistoryNavigation();
      return;
    }
    if (sessionStorage.getItem("nstp-require-login") === "true") return renderLogin();
    let data;
    try {
      data = await request("/api/me");
    } catch (error) {
      if (error.status === 401) return renderLogin();
      throw error;
    }
    const previousUserId = sessionStorage.getItem("nstp-user-id");
    if (previousUserId && previousUserId !== String(data.user.id)) {
      sessionStorage.setItem("nstp-require-login", "true");
      return renderLogin();
    }
    sessionStorage.setItem("nstp-user-id", String(data.user.id));
    state.user = data.user;
    state.csrfToken = data.csrfToken;
    state.timeZone = data.timeZone;
    const requestedView = window.location.hash.slice(1);
    const availableViews = portalNavigation().map(([view]) => view);
    const defaultView = requestedView ? "overview" : "attendance";
    state.activeView = availableViews.includes(requestedView) ? requestedView : defaultView;
    window.history.replaceState(
      { view: state.activeView },
      "",
      `${window.location.pathname}${window.location.search}#${state.activeView}`
    );
    state.demoSessionRole = sessionStorage.getItem("demo-session-role") || "";
    const clock = await request("/api/today");
    state.today = clock.date;
    state.sessionDate = clock.date;
    await renderPortal();
  } catch (error) {
    renderStartupError(error);
  }
}

async function requireLoginAfterHistoryNavigation() {
  state.user = null;
  state.csrfToken = "";
  state.demoSessionRole = "";
  sessionStorage.setItem("nstp-require-login", "true");
  sessionStorage.removeItem("demo-session");
  sessionStorage.removeItem("demo-session-role");
  renderLogin();
  try {
    await request("/api/logout", { method: "POST" });
  } catch (error) {
    const result = document.getElementById("history-return-error");
    if (result) result.textContent = `Unable to clear the previous session: ${errorText(error)}`;
  }
}

window.addEventListener("pageshow", (event) => {
  if (event.persisted) requireLoginAfterHistoryNavigation();
});

function renderSetup() {
  sessionStorage.removeItem("demo-session");
  sessionStorage.removeItem("demo-session-role");
  appRoot.innerHTML = `
    <section class="auth-wrap">
      <div class="auth-card">
        <div class="brand-mark">NSTP</div>
        <div class="eyebrow" style="margin-top:24px">First-time setup</div>
        <h1>Create your admin account</h1>
        <p>This creates the first administrator for your attendance portal. Keep the password somewhere safe.</p>
        <form id="setup-form">
          <div class="field-row">
            <label class="field">Last name<input name="lastName" required maxlength="80" autocomplete="family-name"></label>
            <label class="field">First name<input name="firstName" required maxlength="80" autocomplete="given-name"></label>
          </div>
          <div class="field-row">
            <label class="field">Middle name (optional)<input name="middleName" maxlength="80" autocomplete="additional-name"></label>
            <label class="field">Suffix (optional)<input name="suffix" maxlength="20" autocomplete="honorific-suffix"></label>
          </div>
          <div class="field-row">
            <label class="field">Password<input name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="200"></label>
            <label class="field">ID number<input name="idNumber" required minlength="3" maxlength="40" pattern="[A-Za-z0-9._-]{3,40}" autocomplete="off"></label>
          </div>
          <p class="subtle">The ID number is used to sign in. Use at least 10 characters for the password.</p>
          <div id="setup-error" class="form-error"></div>
          <button class="btn btn-primary btn-block" type="submit">Set up admin</button>
        </form>
        <div class="auth-foot">Saturday sessions · QR attendance · student reflections</div>
      </div>
    </section>`;
  document.getElementById("setup-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    const error = document.getElementById("setup-error");
    error.textContent = "";
    try {
      await request("/api/setup", { method: "POST", body: form });
      reloadApp();
    } catch (failure) {
      error.textContent = errorText(failure);
    }
  });
}

function renderLogin() {
  state.user = null;
  state.csrfToken = "";
  state.activeView = "overview";
  sessionStorage.removeItem("nstp-user-id");
  window.history.replaceState(
    { screen: "login" },
    "",
    `${window.location.pathname}${window.location.search}`
  );
  const demoRoles = [
    ["student", "Student"],
    ["facilitator", "Facilitator"],
    ["admin", "Admin"]
  ].filter(([role]) => state.demoAccountsAvailable[role]);
  appRoot.innerHTML = `
    <section class="auth-wrap signin-wrap">
      <div class="auth-card">
        <img class="signin-logo" src="/nstp-logo.png" alt="NSTP logo">
        <div class="eyebrow" style="margin-top:24px">Saturday attendance</div>
        <h1>Welcome back</h1>
        <p>Sign in to view attendance, manage your class, or submit a reflection.</p>
        <form id="login-form">
          <div class="field"><label for="login-username">Username or ID number</label><input id="login-username" name="username" autocomplete="username" required></div>
          <div class="field"><label for="login-password">Password</label><input id="login-password" name="password" type="password" autocomplete="current-password" required></div>
          <div id="login-error" class="form-error"></div>
          <button class="btn btn-primary btn-block" type="submit">Sign in</button>
        </form>
        <div class="account-prompt">Don't have an account? <button class="text-link" id="show-signup" type="button">Sign up</button></div>
        ${demoRoles.length ? `<div class="demo-login"><div><strong>Quick demo sign-in</strong><span>Demo sessions can change data in this installation. Do not use demo accounts with a live roster.</span></div><div class="demo-buttons">${demoRoles.map(([role, label]) => `<button class="btn btn-secondary btn-block" data-demo-role="${role}" type="button">Continue as demo ${label}</button>`).join("")}</div><div id="demo-login-error" class="form-error"></div></div>` : ""}
        <div id="history-return-error" class="form-error" role="alert"></div>
        <div class="auth-foot">Student accounts can sign up here. Contact your NSTP administrator for staff access.</div>
      </div>
    </section>`;
  document.getElementById("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const error = document.getElementById("login-error");
    error.textContent = "";
    try {
      await request("/api/login", { method: "POST", body: fields });
      sessionStorage.removeItem("nstp-require-login");
      sessionStorage.removeItem("demo-session");
      sessionStorage.removeItem("demo-session-role");
      reloadApp();
    } catch (failure) {
      error.textContent = errorText(failure);
    }
  });
  document.getElementById("show-signup").addEventListener("click", () => renderSignup());
  document.querySelectorAll("[data-demo-role]").forEach((button) => button.addEventListener("click", async () => {
    const buttons = [...document.querySelectorAll("[data-demo-role]")];
    buttons.forEach((item) => { item.disabled = true; });
    document.getElementById("demo-login-error").textContent = "";
    try {
      await request("/api/demo-login", { method: "POST", body: { role: button.dataset.demoRole } });
      sessionStorage.removeItem("nstp-require-login");
      sessionStorage.removeItem("demo-session");
      sessionStorage.setItem("demo-session-role", button.dataset.demoRole);
      reloadApp();
    } catch (error) {
      buttons.forEach((item) => { item.disabled = false; });
      document.getElementById("demo-login-error").textContent = errorText(error);
    }
  }));
}

function renderSignup() {
  appRoot.innerHTML = `
    <section class="auth-wrap signin-wrap">
      <div class="auth-card signup-card">
        <img class="signin-logo" src="/nstp-logo.png" alt="NSTP logo">
        <div class="eyebrow" style="margin-top:24px">Student registration</div>
        <h1>Create your account</h1>
        <p>Sign up as a student. Your student ID will be your username, and a facilitator will assign your section. Hyphens and other punctuation in names are supported.</p>
        <form id="signup-form">
          <div class="field-row">
            <label class="field">First name<input name="firstName" required maxlength="80" autocomplete="given-name"></label>
            <label class="field">Middle initial (optional)<input name="middleName" maxlength="20" autocomplete="additional-name"></label>
          </div>
          <div class="field-row">
            <label class="field">Last name<input name="lastName" required maxlength="80" autocomplete="family-name"></label>
            <label class="field">Suffix (optional)
              <select id="signup-suffix-choice" name="suffixChoice">
                <option value="">None</option>
                <option value="Jr.">Jr.</option>
                <option value="Sr.">Sr.</option>
                <option value="Other">Other</option>
              </select>
            </label>
          </div>
          <div class="field-row">
            <label class="field">Student ID number<input name="idNumber" required minlength="3" maxlength="40" pattern="[A-Za-z0-9._-]{3,40}" autocomplete="username"></label>
            <label class="field">Password<input id="signup-password" name="password" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></label>
          </div>
          <label class="field" id="signup-other-suffix-field" hidden>Other suffix<input id="signup-other-suffix" name="otherSuffix" maxlength="20" autocomplete="honorific-suffix"></label>
          <label class="field">Confirm password<input name="confirmPassword" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></label>
          <p class="subtle">Use at least 10 characters for your password. Your account is active immediately; a facilitator will assign your section.</p>
          <div id="signup-error" class="form-error" role="alert"></div>
          <button class="btn btn-primary btn-block" id="signup-submit" type="submit">Create student account</button>
        </form>
        <div class="account-prompt">Already have an account? <button class="text-link" id="show-login" type="button">Sign in</button></div>
        <div class="auth-foot">For facilitator or administrator access, contact your NSTP administrator.</div>
      </div>
    </section>`;

  const form = document.getElementById("signup-form");
  const error = document.getElementById("signup-error");
  const submit = document.getElementById("signup-submit");
  const suffixChoice = document.getElementById("signup-suffix-choice");
  const otherSuffix = document.getElementById("signup-other-suffix");
  const otherSuffixField = document.getElementById("signup-other-suffix-field");
  document.getElementById("show-login").addEventListener("click", renderLogin);
  suffixChoice.addEventListener("change", () => {
    otherSuffixField.hidden = suffixChoice.value !== "Other";
    otherSuffix.required = suffixChoice.value === "Other";
    if (!otherSuffix.required) otherSuffix.value = "";
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    error.textContent = "";
    if (values.password !== values.confirmPassword) {
      error.textContent = "The passwords do not match.";
      return;
    }
    values.suffix = values.suffixChoice === "Other" ? values.otherSuffix : values.suffixChoice;
    if (values.suffixChoice === "Other" && !values.suffix.trim()) {
      error.textContent = "Enter your suffix.";
      return;
    }
    delete values.confirmPassword;
    delete values.suffixChoice;
    delete values.otherSuffix;
    submit.disabled = true;
    try {
      await request("/api/signup", { method: "POST", body: values });
      sessionStorage.removeItem("nstp-require-login");
      sessionStorage.removeItem("demo-session");
      sessionStorage.removeItem("demo-session-role");
      reloadApp();
    } catch (failure) {
      error.textContent = errorText(failure);
      submit.disabled = false;
    }
  });
}

function portalNavigation() {
  const admin = state.user.role === "admin";
  return [
    ["overview", "Overview"],
    ["attendance", "Attendance"],
    ...(admin ? [["schedule", "Session times"], ["scanner", "QR scanner"], ["roster", "People"], ["sections", "Sections"]] : []),
    ...(state.user.role === "facilitator" ? [["roster", "My section"], ["permissions", "Scanner access"]] : []),
    ...(state.user.role === "facilitator" && state.user.sectionId ? [["scanner", "Attendance scanner"]] : []),
    ...(state.user.role === "student" && state.user.canScan ? [["scanner", "Attendance scanner"]] : []),
    ["assignments", "Assignments"]
  ];
}

async function renderPortal() {
  const nav = portalNavigation();
  if (!nav.some(([view]) => view === state.activeView)) state.activeView = "overview";
  appRoot.innerHTML = `
    <header class="topbar">
      <div class="brand"><img class="brand-logo" src="/nstp-logo.png" alt="NSTP logo"><div><div class="brand-title">Attendance portal</div><div class="brand-caption">Saturday sessions</div></div></div>
      <div class="account"><div><div class="account-name">${escapeHtml(state.user.fullName)}</div><div class="role-pill">${escapeHtml(state.user.role)}</div></div><button id="logout" class="btn btn-secondary btn-small">Sign out</button></div>
    </header>
    ${state.demoSessionRole ? `<div class="demo-banner">Demo ${escapeHtml(state.demoSessionRole)} session: changes may update this installation's demo data.</div>` : ""}
    ${state.user.role === "student" && !state.user.sectionId ? `<div class="section-assignment-banner">Your account is active. A facilitator will assign your section. Refresh or sign in again after assignment to see your section.</div>` : ""}
    <div class="layout">
      <aside class="sidebar"><div class="nav-label">Workspace</div><nav class="nav-list">${nav.map(([key, label]) => `<button class="nav-item ${key === state.activeView ? "active" : ""}" data-view="${key}"><span class="nav-icon">${icons[key]}</span>${label}</button>`).join("")}</nav></aside>
      <section id="main-content" class="main-content"></section>
    </div>`;
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      switchView(button.dataset.view).catch((error) => {
        const result = document.getElementById("scan-result");
        if (result) {
          result.className = "scan-result bad";
          result.textContent = `Unable to stop camera: ${errorText(error)}`;
        } else {
          console.error(error);
        }
      });
    });
  });
  document.getElementById("logout").addEventListener("click", async () => {
    try {
      await releaseCameraScanner();
    } catch (error) {
      const result = document.getElementById("scan-result");
      if (result) {
        result.className = "scan-result bad";
        result.textContent = `Unable to stop camera: ${errorText(error)}`;
        return;
      }
      throw error;
    }
    try {
      await request("/api/logout", { method: "POST" });
    } catch (error) {
      window.alert(`Unable to sign out: ${errorText(error)}`);
      return;
    }
    state.user = null;
    state.csrfToken = "";
    sessionStorage.setItem("nstp-require-login", "true");
    sessionStorage.removeItem("demo-session");
    sessionStorage.removeItem("demo-session-role");
    state.demoSessionRole = "";
    renderLogin();
  });
  await renderView();
}

async function renderView() {
  const main = document.getElementById("main-content");
  if (!main) return;
  main.innerHTML = `<div class="loading">Loading…</div>`;
  try {
    if (state.activeView === "overview") return await renderOverview(main);
    if (state.activeView === "attendance") return await renderAttendance(main);
    if (state.activeView === "scanner") return await renderScanner(main);
    if (state.activeView === "schedule") return await renderSessionSchedule(main);
    if (state.activeView === "roster") return await renderRoster(main);
    if (state.activeView === "sections") return await renderSections(main);
    if (state.activeView === "permissions") return await renderScannerPermissions(main);
    if (state.activeView === "assignments") return await renderAssignments(main);
  } catch (error) {
    main.innerHTML = `<div class="panel form-error">${escapeHtml(errorText(error))}</div>`;
  }
}

function heading(title, description, eyebrow = "NSTP attendance") {
  return `<div class="page-heading"><div><div class="eyebrow">${escapeHtml(eyebrow)}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div></div>`;
}

async function renderOverview(main) {
  const attendance = await request(`/api/attendance?date=${encodeURIComponent(state.sessionDate)}`);
  const assignments = await request("/api/assignments");
  const students = attendance.students;
  const present = students.filter((student) => student.attendanceMark === "present").length;
  const late = students.filter((student) => student.attendanceMark === "late").length;
  const absent = students.filter((student) => student.attendance === "absent").length;
  const submitted = assignments.filter((assignment) => assignment.submission).length;
  main.innerHTML = `${heading("Good day, " + state.user.fullName.split(" ")[0], "A quick look at today's attendance and class activity.", displayDate(state.sessionDate))}
    <div class="stats">
      <article class="stat-card"><div class="stat-label">${state.user.role === "student" ? "My attendance" : "Present on selected date"}</div><div class="stat-value">${state.user.role === "student" ? escapeHtml(students[0]?.attendance || "—") : present}</div><div class="stat-note">${escapeHtml(displayDate(state.sessionDate))}</div></article>
      <article class="stat-card"><div class="stat-label">${state.user.role === "student" ? "My late marks" : "Late check-ins"}</div><div class="stat-value">${state.user.role === "student" ? (students[0]?.lates || 0) : late}</div><div class="stat-note">3 late marks count as 1 absence</div></article>
      <article class="stat-card"><div class="stat-label">${state.user.role === "student" ? "My absences" : "Absent on selected date"}</div><div class="stat-value">${state.user.role === "student" ? (students[0]?.absences || 0) : absent}</div><div class="stat-note">${students.some((student) => student.dropped) ? "Dropped status reached at 3 absences" : "3 absences means dropped"}</div></article>
      <article class="stat-card"><div class="stat-label">${state.user.role === "student" ? "My submissions" : "Assignments"}</div><div class="stat-value">${state.user.role === "student" ? `${submitted}/${assignments.length}` : assignments.length}</div><div class="stat-note">${state.user.role === "student" ? "Submitted reflections" : "Open the module to review work"}</div></article>
    </div>
    <section class="panel">
      <div class="panel-head"><div><h2>${state.user.role === "student" ? "My attendance" : "Attendance snapshot"}</h2><p>${state.user.role === "student" ? "Your check-in and progress." : `Attendance for ${escapeHtml(displayDate(state.sessionDate))}`}</p></div><button class="btn btn-secondary btn-small" id="open-attendance">View attendance</button></div>
      ${attendanceTable(students, state.user.role === "student")}
    </section>
    <section class="panel"><div class="panel-head"><div><h2>Assignments & reflections</h2><p>${assignments.length ? "Review the latest task or continue a submission." : "No assignments have been posted yet."}</p></div><button class="btn btn-secondary btn-small" id="open-assignments">Open module</button></div>
      ${assignments.length ? `<div class="assignment-list">${assignments.slice(0, 2).map((item) => `<article class="assignment-card"><div class="assignment-top"><div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.instructions)}</p></div><span class="badge ${item.submission ? "submitted" : "not-yet"}">${item.submission ? "Submitted" : "Open"}</span></div><div class="assignment-meta">${item.due_date ? `Due ${escapeHtml(displayDate(item.due_date))}` : "No due date"}</div></article>`).join("")}</div>` : `<div class="empty">Assignments posted by your admin will appear here.</div>`}
    </section>`;
  document.getElementById("open-attendance").addEventListener("click", () => switchView("attendance"));
  document.getElementById("open-assignments").addEventListener("click", () => switchView("assignments"));
}

function attendanceTable(students, own = false, allowVoid = false) {
  if (!students.length) return `<div class="empty">No student records are available yet. An administrator can create sections and add students.</div>`;
  return `<div class="table-wrap"><table><thead><tr>${own ? "<th>Date status</th>" : "<th>Student</th>"}<th>Student number</th>${own ? "" : "<th>Section</th>"}<th>Semester</th><th>Attendance</th><th>IN</th><th>OUT</th><th>Late marks</th><th>Absences</th>${allowVoid ? "<th>Action</th>" : ""}</tr></thead><tbody>${students.map((student) => `
    <tr>${own ? `<td><span class="person">${escapeHtml(displayDate(state.sessionDate))}</span></td>` : `<td><span class="person">${escapeHtml(student.full_name)}</span></td>`}
      <td>${escapeHtml(student.username)}</td>${own ? "" : `<td>${escapeHtml(student.section_name || "—")}</td>`}
      <td>${semesterLabel(student.semester)}</td>
      <td><span class="badge ${escapeHtml(attendanceBadgeClass(student))}">${escapeHtml(student.dropped ? "Dropped" : student.attendance)}</span></td>
      <td>${escapeHtml(displayTime(student.check_in))}</td><td>${escapeHtml(displayTime(student.check_out))}</td>
      <td>${Number(student.lates || 0)}</td><td>${Number(student.absences || 0)}</td>
      ${allowVoid ? `<td>${student.can_void ? `<button class="btn btn-danger btn-small" data-void-attendance="${Number(student.user_id)}" data-void-name="${escapeHtml(student.full_name)}" data-void-number="${escapeHtml(student.username)}">Void</button>` : "—"}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
}

function scannerAttendees(attendance, isStudentScanner) {
  return isStudentScanner
    ? attendance.voidableStudents
    : attendance.students.filter((student) => ["present", "late"].includes(student.attendanceMark));
}

function scannerAttendeeTable(students) {
  if (!students.length) return `<div class="empty">No students are marked present or late for this date.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Student</th><th>Student number</th><th>Section</th><th>Semester</th><th>Status</th><th>IN</th><th>OUT</th></tr></thead><tbody>${students.map((student) => `
    <tr><td><span class="person">${escapeHtml(student.full_name)}</span></td><td>${escapeHtml(student.username)}</td>
      <td>${escapeHtml(student.section_name || "—")}</td>
      <td>${semesterLabel(student.semester)}</td>
      <td><span class="badge ${escapeHtml(attendanceBadgeClass(student))}">${escapeHtml(student.attendance)}</span></td>
      <td>${escapeHtml(displayTime(student.check_in))}</td><td>${escapeHtml(displayTime(student.check_out))}</td></tr>`).join("")}</tbody></table></div>`;
}

function semesterAttendanceTable(students) {
  if (!students.length) return `<div class="empty">No student accounts are available for this attendance report.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Student</th><th>Student number</th><th>Section</th><th>Sessions counted</th><th>Present</th><th>Late</th><th>Absences</th><th>Attendance rate</th><th>Semester standing</th></tr></thead><tbody>${students.map((student) => `
    <tr><td><span class="person">${escapeHtml(student.full_name)}</span></td><td>${escapeHtml(student.username)}</td>
      <td>${escapeHtml(student.section_name || "—")}</td>
      <td>${Number(student.sessions_counted || 0)}</td><td>${Number(student.present || 0)}</td><td>${Number(student.late || 0)}</td>
      <td>${Number(student.absences || 0)}</td><td>${student.attendance_rate === null ? "—" : `${Number(student.attendance_rate)}%`}</td>
      <td><span class="badge ${student.dropped ? "dropped" : "present"}">${student.sessions_counted ? (student.dropped ? "Dropped" : "Active") : "No sessions"}</span></td></tr>`).join("")}</tbody></table></div>`;
}

function semesterReportTitle(semester, own) {
  const name = semester === 1 ? "First" : "Second";
  return own ? `My ${name.toLowerCase()}-semester result` : `${name}-semester overall attendance`;
}

function semesterLabel(semester) {
  return Number(semester) === 1 ? "1st Semester" :
    Number(semester) === 2 ? "2nd Semester" : "—";
}

function semesterReportDetails(semester) {
  const progress = semester.asOfDate < semester.startDate
    ? "Not started yet"
    : `Results through ${displayDate(semester.asOfDate)}`;
  const outsideTermSessions = Number(semester.outsideTermSessions || 0);
  const assignmentNote = outsideTermSessions
    ? ` · ${outsideTermSessions} scanned Saturday session${outsideTermSessions === 1 ? "" : "s"} assigned outside the term dates`
    : "";
  return `${displayDate(semester.startDate)}–${displayDate(semester.endDate)} · ${Number(semester.scheduledSaturdays)} Saturdays in term · ${progress}${assignmentNote}`;
}

async function renderAttendance(main) {
  const [students, semester] = await Promise.all([
    request(`/api/attendance?date=${encodeURIComponent(state.sessionDate)}`),
    request("/api/attendance/semester")
  ]);
  const own = state.user.role === "student";
  main.innerHTML = `${heading("Attendance", own ? "Review your attendance and Saturday standing." : "Review daily check-ins and Saturday attendance standing.", "Attendance records")}
    ${own ? `<section class="panel"><div class="panel-head"><div><h2>My attendance codes</h2><p>Student ID number: <strong>${escapeHtml(state.user.username)}</strong>. Show either code to an authorized scanner, or give this ID number for manual attendance.</p></div></div>
      <div class="code-grid">
        <div class="code-card"><strong>QR code</strong><img src="/api/qr/${encodeURIComponent(state.user.id)}" alt="Your attendance QR code"><a class="btn btn-primary btn-small" href="/api/qr/${encodeURIComponent(state.user.id)}" download="nstp-qr-${encodeURIComponent(state.user.id)}.png">Download QR</a></div>
        <div class="code-card"><strong>Code 128 barcode</strong><img class="barcode-image" src="/api/barcode/${encodeURIComponent(state.user.id)}" alt="Your attendance barcode"><a class="btn btn-primary btn-small" href="/api/barcode/${encodeURIComponent(state.user.id)}" download="nstp-barcode-${encodeURIComponent(state.user.id)}.png">Download barcode</a></div>
      </div>
    </section>` : ""}
    <section class="panel"><div class="panel-head"><div><h2>${own ? "My record" : "Session roster"}</h2><p>One IN and one OUT record per student per date.</p></div><div class="toolbar"><label class="attendance-date-filter-control" for="session-date"><span>Filter by date</span><input class="date-input attendance-date-filter" id="session-date" type="date" value="${escapeHtml(state.sessionDate)}"></label>${state.user.role === "admin" ? `<button class="btn btn-primary btn-small" id="scan-shortcut">Scan QR</button>` : ""}</div></div>
    <div id="attendance-message" class="form-success"></div><div id="attendance-error" class="form-error"></div>${attendanceTable(students.students, own, !own && students.canVoidSection)}</section>
    ${own && state.user.canScan ? `<section class="panel"><div class="panel-head"><div><h2>Section attendance</h2><p>Void an active record for a student in your section on the selected date.</p></div></div>
      ${students.canVoidSection
        ? students.voidableStudents.length ? attendanceTable(students.voidableStudents, false, true) : `<div class="empty">There are no active attendance records to void for this date.</div>`
        : `<div class="empty">Only current or past attendance dates can be voided.</div>`}
    </section>` : ""}
    <section class="panel" id="semester-report"><div class="panel-head"><div><h2 id="semester-report-title">${escapeHtml(semesterReportTitle(semester.semester, own))}</h2><p id="semester-report-details">${escapeHtml(semesterReportDetails(semester))}</p></div>
      <div class="toolbar"><label for="semester-select">Semester</label><select class="date-input" id="semester-select" aria-label="Semester"><option value="1" ${semester.semester === 1 ? "selected" : ""}>1st Semester</option><option value="2" ${semester.semester === 2 ? "selected" : ""}>2nd Semester</option></select></div>
    </div>
      <div id="semester-report-error" class="form-error"></div><div id="semester-report-table">${semesterAttendanceTable(semester.students)}</div>
    </section>`;
  let selectedSemester = semester.semester;
  const semesterSelect = document.getElementById("semester-select");
  semesterSelect.addEventListener("change", async () => {
    semesterSelect.disabled = true;
    try {
      const report = await request(`/api/attendance/semester?semester=${encodeURIComponent(semesterSelect.value)}`);
      selectedSemester = report.semester;
      document.getElementById("semester-report-title").textContent = semesterReportTitle(report.semester, own);
      document.getElementById("semester-report-details").textContent = semesterReportDetails(report);
      document.getElementById("semester-report-table").innerHTML = semesterAttendanceTable(report.students);
      document.getElementById("semester-report-error").textContent = "";
    } catch (error) {
      semesterSelect.value = String(selectedSemester);
      document.getElementById("semester-report-error").textContent = errorText(error);
    } finally {
      semesterSelect.disabled = false;
    }
  });
  document.querySelectorAll("[data-void-attendance]").forEach((button) => button.addEventListener("click", async () => {
    const studentName = button.dataset.voidName;
    const studentNumber = button.dataset.voidNumber;
    if (!window.confirm(`Void ${studentName} (student number ${studentNumber})'s attendance for ${displayDate(state.sessionDate)}? The record will remain visible as voided.`)) return;
    button.disabled = true;
    try {
      const data = await request(`/api/attendance/${button.dataset.voidAttendance}/void`, {
        method: "POST",
        body: { date: state.sessionDate }
      });
      await renderAttendance(main);
      document.getElementById("attendance-message").textContent = `${data.student} (student number ${studentNumber})'s attendance has been voided.`;
    } catch (error) {
      document.getElementById("attendance-error").textContent = errorText(error);
      button.disabled = false;
    }
  }));
  document.getElementById("session-date").addEventListener("change", async (event) => {
    const chosen = event.currentTarget.value;
    if (!chosen) return;
    try {
      await request(`/api/attendance?date=${encodeURIComponent(chosen)}`);
      state.sessionDate = chosen;
      await renderAttendance(main);
    } catch (error) {
      document.getElementById("attendance-error").textContent = errorText(error);
    }
  });
  document.getElementById("scan-shortcut")?.addEventListener("click", () => switchView("scanner"));
}

async function releaseCameraScanner() {
  if (!state.scanner) return;
  if (state.scanner.isScanning) await state.scanner.stop();
  state.scanner.clear();
  state.scanner = null;
}

async function switchView(view, { updateHistory = true } = {}) {
  if (!portalNavigation().some(([availableView]) => availableView === view)) view = "overview";
  if (view === state.activeView) return;
  await releaseCameraScanner();
  state.activeView = view;
  if (updateHistory) {
    window.history.pushState(
      { view },
      "",
      `${window.location.pathname}${window.location.search}#${view}`
    );
  }
  await renderPortal();
}

window.addEventListener("popstate", () => {
  if (!state.user) return;
  const requestedView = window.location.hash.slice(1);
  const availableViews = portalNavigation().map(([view]) => view);
  const view = availableViews.includes(requestedView) ? requestedView : "overview";
  if (view !== requestedView) {
    window.history.replaceState(
      { view },
      "",
      `${window.location.pathname}${window.location.search}#${view}`
    );
  }
  switchView(view, { updateHistory: false }).catch((error) => {
    console.error("Unable to restore the previous view.", error);
  });
});

async function renderSessionSchedule(main) {
  let selectedDate = state.sessionDate;
  let schedule;
  try {
    schedule = await request(`/api/session-schedule?date=${encodeURIComponent(selectedDate)}`);
  } catch (error) {
    main.innerHTML = `<div class="panel form-error">${escapeHtml(errorText(error))}</div>`;
    return;
  }
  const setFields = (values) => {
    document.getElementById("check-in-start").value = values.checkInStart;
    document.getElementById("on-time-until").value = values.onTimeUntil;
    document.getElementById("check-out-start").value = values.checkOutStart;
    document.getElementById("check-out-end").value = values.checkOutEnd;
  };
  main.innerHTML = `${heading("Attendance session times", "Set a check-in and check-out schedule for any attendance date.", "Admin settings")}
    <section class="panel">
      <div class="panel-head"><div><h2>Session schedule</h2><p>Unconfigured dates use the default times shown below.</p></div>
        <div class="field"><label for="schedule-date">Attendance date</label><input class="date-input" id="schedule-date" type="date" value="${escapeHtml(selectedDate)}"></div>
      </div>
      <form id="session-schedule-form">
        <div class="field-row">
          <label class="field" for="check-in-start">Check-in opens<input id="check-in-start" name="checkInStart" type="time" required value="${escapeHtml(schedule.checkInStart)}"></label>
          <label class="field" for="on-time-until">On-time through<input id="on-time-until" name="onTimeUntil" type="time" required value="${escapeHtml(schedule.onTimeUntil)}"></label>
        </div>
        <div class="field-row">
          <label class="field" for="check-out-start">Check-out opens<input id="check-out-start" name="checkOutStart" type="time" required value="${escapeHtml(schedule.checkOutStart)}"></label>
          <label class="field" for="check-out-end">Check-out closes<input id="check-out-end" name="checkOutEnd" type="time" required value="${escapeHtml(schedule.checkOutEnd)}"></label>
        </div>
        <p class="subtle">Late check-ins remain accepted after the on-time time. Check-out is allowed only within its configured time range.</p>
        <div id="schedule-message" role="status"></div>
        <button class="btn btn-primary" type="submit">Save times for this date</button>
      </form>
    </section>`;
  const dateInput = document.getElementById("schedule-date");
  dateInput.addEventListener("change", async () => {
    const chosen = dateInput.value;
    if (!chosen) return;
    try {
      schedule = await request(`/api/session-schedule?date=${encodeURIComponent(chosen)}`);
      selectedDate = chosen;
      setFields(schedule);
      document.getElementById("schedule-message").textContent = schedule.configured
        ? "Custom times are saved for this date."
        : "This date is using the default times.";
      document.getElementById("schedule-message").className = "form-success";
    } catch (error) {
      dateInput.value = selectedDate;
      const message = document.getElementById("schedule-message");
      message.textContent = errorText(error);
      message.className = "form-error";
    }
  });
  document.getElementById("session-schedule-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const message = document.getElementById("schedule-message");
    message.textContent = "";
    message.className = "";
    try {
      schedule = await request("/api/session-schedule", {
        method: "PUT",
        body: { date: selectedDate, ...values }
      });
      setFields(schedule);
      message.textContent = `Times saved for ${displayDate(selectedDate)}.`;
      message.className = "form-success";
    } catch (error) {
      message.textContent = errorText(error);
      message.className = "form-error";
    }
  });
}

async function renderScanner(main) {
  const isStudentScanner = state.user.role === "student";
  const isFacilitatorScanner = state.user.role === "facilitator";
  const isSectionScanner = isStudentScanner || isFacilitatorScanner;
  const today = await request("/api/today");
  let scanDate = today.date;
  state.today = today.date;
  const [schedule, attendance] = await Promise.all([
    request(`/api/session-schedule?date=${encodeURIComponent(scanDate)}`),
    request(`/api/attendance?date=${encodeURIComponent(scanDate)}`)
  ]);
  const attendees = scannerAttendees(attendance, isStudentScanner);
  main.innerHTML = `${heading(
    isSectionScanner ? "Section attendance scanner" : "Code check-in",
    isSectionScanner
      ? `Scan QR codes or barcodes for students in ${state.user.sectionName || "your section"}.`
      : "Scan a student's QR code or Code 128 barcode for IN or OUT on any day.",
    isStudentScanner ? "Facilitator-authorized scanner" : isFacilitatorScanner ? "Facilitator scanner" : "Admin scanner"
  )}
    <div class="scanner-grid">
      <section class="panel"><div class="panel-head"><div><h2>Camera scanner</h2><p>Allow camera access when your browser asks.</p></div></div>
        <div class="scanner-box">
          <div id="qr-reader"></div>
          <div id="scan-target" class="scan-target" aria-hidden="true"></div>
        </div>
        <div class="toolbar" style="margin-top:12px"><button class="btn btn-primary" id="start-camera">Start camera</button><button class="btn btn-secondary" id="stop-camera" disabled>Stop camera</button></div>
        <div id="scan-result" class="scan-result">Scans can record attendance every day. An OUT without a same-day IN is accepted as late during the configured check-out time.</div>
      </section>
      <section class="panel"><h2>${isStudentScanner ? "Scan classmates" : "Record attendance"}</h2><p class="subtle">Check-in opens at ${escapeHtml(displayTime(schedule.checkInStart))}; check-ins after ${escapeHtml(displayTime(schedule.onTimeUntil))} are late. Check-out is allowed from ${escapeHtml(displayTime(schedule.checkOutStart))} to ${escapeHtml(displayTime(schedule.checkOutEnd))} only.</p>
        <div class="field"><label for="scan-semester">Semester for this attendance</label><select id="scan-semester"><option value="1" ${today.semester === 1 ? "selected" : ""}>1st Semester</option><option value="2" ${today.semester === 2 ? "selected" : ""}>2nd Semester</option></select><p class="subtle">New attendance records will be assigned to the selected semester.</p></div>
        <div class="field"><label for="scan-action">Scan action</label><select id="scan-action"><option value="in">Attendance IN</option><option value="out">Attendance OUT</option></select></div>
        <p class="subtle">An OUT scan without a same-day IN is accepted as late.</p>
        <div class="field"><label for="manual-student-id">Student ID number</label><input id="manual-student-id" autocomplete="off" inputmode="text" placeholder="For example, 20231061"></div>
        <button class="btn btn-secondary btn-block" id="manual-scan">Record by ID number</button>
        <p class="auth-foot">${isStudentScanner ? "Your facilitator granted scanner access for this section. Your permission can be revoked at any time." : isFacilitatorScanner ? "You can record attendance only for students in your assigned section. Use Scanner access to authorize one student helper." : "Supported camera codes: QR and common 1D barcodes including Code 128, Code 39, EAN, and UPC."}</p>
      </section>
    </div>
    <section class="panel"><div class="panel-head"><div><h2>Attended students</h2><p id="scanner-session-date">Attendance recorded for ${escapeHtml(displayDate(scanDate))}.</p></div><span class="badge" id="scanner-attendee-count">${attendees.length} attended</span></div>
      <div id="scanner-attendee-error" class="form-error"></div><div id="scanner-attendee-list">${scannerAttendeeTable(attendees)}</div>
    </section>`;
  const result = document.getElementById("scan-result");
  const start = document.getElementById("start-camera");
  const stop = document.getElementById("stop-camera");
  let busy = false;
  let lastScannedToken = "";
  let lastScannedAt = 0;
  let targetResetTimer;
  async function refreshAttendees() {
    const updatedAttendance = await request(`/api/attendance?date=${encodeURIComponent(scanDate)}`);
    const updatedAttendees = scannerAttendees(updatedAttendance, isStudentScanner);
    document.getElementById("scanner-attendee-count").textContent = `${updatedAttendees.length} attended`;
    document.getElementById("scanner-attendee-list").innerHTML = scannerAttendeeTable(updatedAttendees);
  }
  function handleDecodedCode(token) {
    const target = document.getElementById("scan-target");
    target.classList.add("scan-target-read");
    clearTimeout(targetResetTimer);
    targetResetTimer = setTimeout(() => target.classList.remove("scan-target-read"), 1200);
    const now = Date.now();
    if (busy || (token === lastScannedToken && now - lastScannedAt < 3000)) return;
    lastScannedToken = token;
    lastScannedAt = now;
    submitScan(token);
  }
  async function submitScan(code, byStudentIdNumber = false) {
    if (busy) return;
    busy = true;
    try {
      const action = document.getElementById("scan-action").value;
      const data = await request("/api/attendance/scan", {
        method: "POST",
        body: {
          ...(byStudentIdNumber ? { studentIdNumber: code } : { qrToken: code }),
          action,
          semester: Number(document.getElementById("scan-semester").value)
        }
      });
      if (data.date !== scanDate) {
        scanDate = data.date;
        state.today = data.date;
        document.getElementById("scanner-session-date").textContent =
          `Attendance recorded for ${displayDate(scanDate)}.`;
      }
      result.className = "scan-result good";
      result.textContent = `${data.student} (student number ${data.studentNumber}) · ${semesterLabel(data.semester)} · ${data.action} at ${displayTime(data.time)} · ${data.status}`;
      document.getElementById("manual-student-id").value = "";
      try {
        await refreshAttendees();
        document.getElementById("scanner-attendee-error").textContent = "";
      } catch (error) {
        document.getElementById("scanner-attendee-error").textContent = `Attendance was recorded, but the list could not be refreshed: ${errorText(error)}`;
      }
    } catch (error) {
      result.className = "scan-result bad";
      result.textContent = errorText(error);
    } finally {
      busy = false;
    }
  }
  document.getElementById("manual-scan").addEventListener("click", () => {
    const studentIdNumber = document.getElementById("manual-student-id").value.trim();
    if (studentIdNumber) submitScan(studentIdNumber, true);
    else {
      result.className = "scan-result bad";
      result.textContent = "Enter the student's ID number.";
    }
  });
  start.addEventListener("click", async () => {
    if (state.scanner?.isScanning) return;
    if (!state.scanner) {
      state.scanner = new Html5Qrcode("qr-reader", {
        formatsToSupport: [
          Html5QrcodeSupportedFormats.QR_CODE,
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.CODE_93,
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E,
          Html5QrcodeSupportedFormats.ITF
        ]
      });
    }
    start.disabled = true;
    start.textContent = "Starting camera…";
    result.className = "scan-result";
    result.textContent = "Requesting camera access…";
    try {
      const cameras = await Html5Qrcode.getCameras();
      if (!cameras.length) throw new Error("No camera was found. Connect a camera or use manual code entry.");
      const camera = cameras.find(({ label }) => /back|rear|environment/i.test(label)) || cameras[0];
      await state.scanner.start(
        camera.id,
        {
          fps: 10,
          qrbox: (width, height) => {
            const size = Math.max(1, Math.floor(Math.min(width, height) * 0.72));
            document.getElementById("scan-target").style.setProperty("--qr-target-size", `${size}px`);
            return { width: size, height: size };
          }
        },
        handleDecodedCode
      );
      start.textContent = "Camera running";
      stop.disabled = false;
      result.className = "scan-result";
      result.textContent = "Camera is ready. Hold a student QR code or barcode in view.";
    } catch (error) {
      start.disabled = false;
      start.textContent = "Start camera";
      result.className = "scan-result bad";
      result.textContent = cameraErrorText(error);
    }
  });
  stop.addEventListener("click", async () => {
    try {
      if (state.scanner?.isScanning) await state.scanner.stop();
      start.disabled = false;
      start.textContent = "Start camera";
      stop.disabled = true;
      result.className = "scan-result";
      result.textContent = "Camera stopped.";
    } catch (error) {
      result.className = "scan-result bad";
      result.textContent = `Unable to stop camera: ${errorText(error)}`;
    }
  });
}

async function renderScannerPermissions(main) {
  const data = await request("/api/scanner-permissions");
  main.innerHTML = `${heading("Scanner access", "Authorize one student from your section to scan classmates' QR codes and barcodes.", "Facilitator tools")}
    <section class="panel">
      ${!data.section
        ? `<div class="empty">Your facilitator account is not assigned to a section yet. Ask an admin to assign your section from the People page.</div>`
        : `<div class="panel-head"><div><h2>${escapeHtml(data.section.name)}</h2><p>One student can hold scanner permission for this section at a time. Permission stays active until revoked.</p></div></div>
          ${data.permission
            ? `<div class="permission-summary"><div><span class="badge submitted">Scanner authorized</span><div class="person" style="margin-top:9px">${escapeHtml(data.permission.full_name)}</div><div class="cell-sub">Student number: ${escapeHtml(data.permission.username)} · granted ${escapeHtml(displayDate(data.permission.granted_at.slice(0, 10)))}</div></div><button class="btn btn-danger btn-small" id="revoke-scanner">Revoke access</button></div>`
            : data.students.length
              ? `<form id="grant-scanner-form"><div class="field"><label for="scanner-student">Choose one student in your section</label><select id="scanner-student" name="studentId" required>${data.students.map((student) => `<option value="${student.id}">${escapeHtml(student.full_name)} — Student number: ${escapeHtml(student.username)}</option>`).join("")}</select></div><button class="btn btn-primary" type="submit">Grant scanner permission</button></form>`
              : `<div class="empty">There are no students in this section yet.</div>`
          }`
      }
      <div id="scanner-permission-error" class="form-error"></div>
    </section>
    <section class="panel"><h2>Permission limits</h2><p class="subtle">The authorized student can scan attendance only for students in this section. They cannot manage accounts or sections. Permission stays active until revoked. Ask the student to refresh or sign in again to see the scanner.</p></section>`;
  const grantForm = document.getElementById("grant-scanner-form");
  grantForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = document.getElementById("scanner-permission-error");
    error.textContent = "";
    try {
      await request("/api/scanner-permissions", {
        method: "POST",
        body: { studentId: new FormData(grantForm).get("studentId") }
      });
      await renderScannerPermissions(main);
    } catch (failure) {
      error.textContent = errorText(failure);
    }
  });
  document.getElementById("revoke-scanner")?.addEventListener("click", async () => {
    try {
      await request("/api/scanner-permissions", { method: "DELETE" });
      await renderScannerPermissions(main);
    } catch (error) {
      document.getElementById("scanner-permission-error").textContent = errorText(error);
    }
  });
}

async function renderRoster(main) {
  const admin = state.user.role === "admin";
  const sectionAssigned = Boolean(state.user.sectionId);
  const [users, sections, unassignedStudents] = await Promise.all([
    request("/api/users"),
    admin ? request("/api/sections") : Promise.resolve([]),
    state.user.role === "facilitator" && sectionAssigned
      ? request("/api/unassigned-students").then((data) => data.students)
      : Promise.resolve([])
  ]);
  const facilitators = admin ? users.filter((user) => user.role === "facilitator") : [];
  const canViewCodes = admin || state.user.role === "facilitator";
  const headingText = admin ? "People" : "My section";
  const description = admin
    ? "Create student and facilitator accounts. Students receive a personal QR code and barcode."
    : `View your assigned section, ${state.user.sectionName || "—"}, add students, and access their attendance codes.`;
  const accountForm = !admin && !sectionAssigned
    ? `<div class="empty">Your facilitator account is not assigned to a section yet. Ask an admin to assign one before adding students.</div>`
    : admin
      ? `<form id="user-form">
        <div class="field-row">
          <label class="field">Last name<input name="lastName" required maxlength="80" autocomplete="family-name"></label>
          <label class="field">First name<input name="firstName" required maxlength="80" autocomplete="given-name"></label>
        </div>
        <div class="field-row">
          <label class="field">Middle name (optional)<input name="middleName" maxlength="80" autocomplete="additional-name"></label>
          <label class="field">Suffix (optional)<input name="suffix" maxlength="20" autocomplete="honorific-suffix"></label>
        </div>
        <div class="field-row">
          <label class="field">Password<input name="password" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></label>
          <label class="field">ID number<input name="idNumber" required minlength="3" maxlength="40" pattern="[A-Za-z0-9._-]{3,40}" autocomplete="off"></label>
        </div>
        <div class="field-row">
          <label class="field">Role<select name="role" id="account-role"><option value="student">Student</option><option value="facilitator">Facilitator</option><option value="admin">Admin</option></select></label>
        </div>
        <div class="field" id="account-section-field"><label>Section</label><select name="sectionId" id="account-section" required>${sections.length ? sections.map((section) => `<option value="${section.id}">${escapeHtml(section.name)}</option>`).join("") : '<option value="">Create a section first</option>'}</select></div>
        <div id="user-error" class="form-error"></div><button class="btn btn-primary" id="create-user-button" type="submit">Create student</button>
      </form>`
      : `<form id="user-form">
        <div class="field-row">
          <label class="field">Last name<input name="lastName" required maxlength="80" autocomplete="family-name"></label>
          <label class="field">First name<input name="firstName" required maxlength="80" autocomplete="given-name"></label>
        </div>
        <div class="field-row">
          <label class="field">Middle name (optional)<input name="middleName" maxlength="80" autocomplete="additional-name"></label>
          <label class="field">Suffix (optional)<input name="suffix" maxlength="20" autocomplete="honorific-suffix"></label>
        </div>
        <div class="field-row">
          <label class="field">Password<input name="password" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></label>
          <label class="field">ID number<input name="idNumber" required minlength="3" maxlength="40" pattern="[A-Za-z0-9._-]{3,40}" autocomplete="off"></label>
        </div>
        <p class="subtle">Middle name and suffix are optional. The student ID number is also used to sign in. New students will be assigned to ${escapeHtml(state.user.sectionName)}.</p>
        <div id="user-error" class="form-error"></div><button class="btn btn-primary" id="create-user-button" type="submit">Create student</button>
      </form>`;
  const accountRows = users.map((user) => `<tr>
    <td class="person">${escapeHtml(user.full_name)}</td><td>${escapeHtml(user.username)}</td>
    ${admin ? `<td><span class="badge">${escapeHtml(user.role)}</span></td>` : ""}
    <td>${escapeHtml(user.section_name || "—")}</td>
    <td>${user.role === "student" ? `<span class="badge ${user.canScan ? "submitted" : ""}">${user.canScan ? "Authorized" : "Viewer"}</span>` : "—"}</td>
    ${canViewCodes ? `<td>${user.role === "student" ? `<button class="btn btn-secondary btn-small" data-code-user="${user.id}" data-code-name="${escapeHtml(user.full_name)}" data-code-username="${escapeHtml(user.username)}">View codes</button>` : "—"}</td>` : ""}
  </tr>`).join("");
  const unassignedRows = unassignedStudents.map((student) => `<tr>
    <td class="person">${escapeHtml(student.full_name)}</td>
    <td>${escapeHtml(student.username)}</td>
    <td><button class="btn btn-primary btn-small" data-assign-signup="${Number(student.id)}" aria-label="Assign ${escapeHtml(student.full_name)} to my section">Assign to my section</button></td>
  </tr>`).join("");
  const facilitatorRows = facilitators.map((facilitator) => `<tr>
    <td><span class="person">${escapeHtml(facilitator.full_name)}</span></td>
    <td>${escapeHtml(facilitator.username)}</td>
    <td>${sections.length
      ? `<form class="inline-section-form" data-facilitator-id="${facilitator.id}"><select name="sectionId" required aria-label="Section for ${escapeHtml(facilitator.full_name)}"><option value="" disabled ${facilitator.section_id ? "" : "selected"}>Select a section</option>${sections.map((section) => `<option value="${section.id}" ${section.id === facilitator.section_id ? "selected" : ""}>${escapeHtml(section.name)}</option>`).join("")}</select><button class="btn btn-secondary btn-small" type="submit">Save</button><span class="form-error"></span></form>`
      : `<span class="subtle">Create a section first</span>`}</td>
  </tr>`).join("");
  const facilitatorPanel = admin ? `<section class="panel"><div class="panel-head"><div><h2>Facilitators and sections</h2><p>Choose the section each facilitator will teach.</p></div><span class="badge">${facilitators.length} facilitator${facilitators.length === 1 ? "" : "s"}</span></div>
      ${facilitators.length ? `<div class="table-wrap"><table><thead><tr><th>Facilitator</th><th>Username</th><th>Assigned section</th></tr></thead><tbody>${facilitatorRows}</tbody></table></div>` : `<div class="empty">No facilitator accounts yet. Create a facilitator account above.</div>`}
    </section>` : "";
  const unassignedPanel = !admin ? `<section class="panel">
      <div class="panel-head"><div><h2>Unassigned sign-ups</h2><p>Assign each student to ${escapeHtml(state.user.sectionName || "your section")}.</p></div><span class="badge">${unassignedStudents.length} waiting</span></div>
      ${!sectionAssigned
        ? `<div class="empty">Ask an admin to assign your facilitator account to a section before assigning students.</div>`
        : unassignedStudents.length
          ? `<div class="table-wrap"><table><thead><tr><th>Student</th><th>Student ID number</th><th>Action</th></tr></thead><tbody>${unassignedRows}</tbody></table></div>`
          : `<div class="empty">No new student sign-ups are waiting for section assignment.</div>`}
      <div id="unassigned-signups-error" class="form-error" role="alert"></div>
    </section>` : "";
  const headers = `<th>Name</th><th>${admin ? "ID number / username" : "Student ID number"}</th>${admin ? "<th>Role</th>" : ""}<th>Section</th><th>Scanner access</th>${canViewCodes ? "<th>Attendance codes</th>" : ""}`;
  main.innerHTML = `${heading(headingText, description, admin ? "Admin tools" : "Facilitator tools")}
    <section class="panel"><div class="panel-head"><div><h2>${admin ? "Add an account" : "Add a student"}</h2><p>${admin ? "Facilitators and students can view attendance; students can submit assignments." : "Students can view attendance and submit assignments."}</p></div></div>
      ${accountForm}
    </section>
    ${facilitatorPanel}
    ${unassignedPanel}
    <section class="panel"><div class="panel-head"><div><h2>${admin ? "Accounts" : `Students in ${state.user.sectionName || "your section"}`}</h2><p>${users.length} ${admin ? "total account" : "student account"}${users.length === 1 ? "" : "s"}</p></div></div>
      ${users.length ? `<div class="table-wrap"><table><thead><tr>${headers}</tr></thead><tbody>${accountRows}</tbody></table></div>` : `<div class="empty">${admin ? "No accounts have been created." : "No students have been added to your section yet."}</div>`}
    </section><div id="qr-modal-root"></div>`;
  const role = document.getElementById("account-role");
  if (role) {
    const sectionField = document.getElementById("account-section-field");
    const sectionSelect = document.getElementById("account-section");
    const createUserButton = document.getElementById("create-user-button");
    const updateAccountFields = () => {
      sectionField.classList.toggle("hidden", role.value === "admin");
      sectionSelect.required = role.value !== "admin";
      createUserButton.textContent = role.value === "student" ? "Create student" : "Create account";
    };
    role.addEventListener("change", () => {
      updateAccountFields();
    });
    updateAccountFields();
  }
  document.querySelectorAll("[data-facilitator-id]").forEach((form) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await request(`/api/users/${encodeURIComponent(form.dataset.facilitatorId)}/section`, {
        method: "PATCH",
        body: { sectionId: new FormData(form).get("sectionId") }
      });
      await renderRoster(main);
    } catch (error) {
      form.querySelector(".form-error").textContent = errorText(error);
    }
  }));
  document.querySelectorAll("[data-assign-signup]").forEach((button) => button.addEventListener("click", async () => {
    button.disabled = true;
    const error = document.getElementById("unassigned-signups-error");
    error.textContent = "";
    try {
      await request(`/api/unassigned-students/${encodeURIComponent(button.dataset.assignSignup)}/section`, {
        method: "PATCH",
        body: {}
      });
      await renderRoster(main);
    } catch (failure) {
      error.textContent = errorText(failure);
      button.disabled = false;
    }
  }));
  document.getElementById("user-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const error = document.getElementById("user-error");
    error.textContent = "";
    try {
      await request("/api/users", { method: "POST", body: values });
      await renderRoster(main);
    } catch (failure) { error.textContent = errorText(failure); }
  });
  document.querySelectorAll("[data-code-user]").forEach((button) => button.addEventListener("click", () => {
    const userId = button.dataset.codeUser;
    const name = button.dataset.codeName;
    const studentNumber = button.dataset.codeUsername;
    document.getElementById("qr-modal-root").innerHTML = `<div class="modal-backdrop" id="code-backdrop"><div class="modal code-modal"><h2>${escapeHtml(name)}</h2><p class="subtle">Student number: ${escapeHtml(studentNumber)} · Personal attendance codes</p><div class="code-grid"><div class="code-card"><strong>QR code</strong><img src="/api/qr/${encodeURIComponent(userId)}" alt="Attendance QR code for ${escapeHtml(name)}"><a class="btn btn-primary btn-small" href="/api/qr/${encodeURIComponent(userId)}" download="nstp-qr-${encodeURIComponent(userId)}.png">Download QR</a></div><div class="code-card"><strong>Code 128 barcode</strong><img class="barcode-image" src="/api/barcode/${encodeURIComponent(userId)}" alt="Attendance Code 128 barcode for ${escapeHtml(name)}"><a class="btn btn-primary btn-small" href="/api/barcode/${encodeURIComponent(userId)}" download="nstp-barcode-${encodeURIComponent(userId)}.png">Download barcode</a></div></div><div class="modal-actions"><button class="btn btn-secondary" id="close-codes">Close</button></div></div></div>`;
    document.getElementById("close-codes").addEventListener("click", () => document.getElementById("qr-modal-root").innerHTML = "");
    document.getElementById("code-backdrop").addEventListener("click", (event) => {
      if (event.target.id === "code-backdrop") document.getElementById("qr-modal-root").innerHTML = "";
    });
  }));
}

async function renderSections(main) {
  const sections = await request("/api/sections");
  main.innerHTML = `${heading("Sections", "Add as many NSTP sections as you need; there is no 22-section limit.", "Class setup")}
    <section class="panel"><div class="panel-head"><div><h2>Create a section</h2><p>Section names must be unique.</p></div></div>
      <form id="section-form" class="toolbar"><input class="date-input" style="width:min(100%,320px)" name="name" maxlength="80" placeholder="e.g. NSTP 1 - Section A" required><button class="btn btn-primary" type="submit">Add section</button></form>
      <div id="section-error" class="form-error"></div>
    </section>
    <section class="panel"><div class="panel-head"><div><h2>All sections</h2><p>${sections.length} section${sections.length === 1 ? "" : "s"}</p></div></div>
      ${sections.length ? `<div class="section-grid">${sections.map((section) => `<article class="section-card"><strong>${escapeHtml(section.name)}</strong><span>${section.student_count} student${section.student_count === 1 ? "" : "s"}</span></article>`).join("")}</div>` : `<div class="empty">Create your first section to start enrolling students.</div>`}
    </section>`;
  document.getElementById("section-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get("name");
    try {
      await request("/api/sections", { method: "POST", body: { name } });
      await renderSections(main);
    } catch (error) {
      document.getElementById("section-error").textContent = errorText(error);
    }
  });
}

async function renderAssignments(main) {
  const assignments = await request("/api/assignments");
  const admin = state.user.role === "admin";
  main.innerHTML = `${heading("Assignments & reflections", admin ? "Post prompts, track submissions, and review student responses." : "Read each prompt and submit your written assignment or reflection.", "Learning module")}
    ${admin ? `<section class="panel"><div class="panel-head"><div><h2>Post an assignment</h2><p>Students can submit or revise their response until the due date.</p></div></div>
      <form id="assignment-form"><div class="field"><label>Title</label><input name="title" maxlength="120" required></div><div class="field"><label>Instructions / reflection prompt</label><textarea name="instructions" maxlength="5000" required></textarea></div><div class="field" style="max-width:260px"><label>Due date (optional)</label><input name="dueDate" type="date"></div><div id="assignment-error" class="form-error"></div><button class="btn btn-primary" type="submit">Post assignment</button></form>
    </section>` : ""}
    <section class="assignment-list">${assignments.length ? assignments.map((item) => renderAssignmentCard(item, admin)).join("") : `<div class="panel empty">No assignments have been posted yet.</div>`}</section>`;
  if (admin) {
    document.getElementById("assignment-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(event.currentTarget));
      try {
        await request("/api/assignments", { method: "POST", body: values });
        await renderAssignments(main);
      } catch (error) {
        document.getElementById("assignment-error").textContent = errorText(error);
      }
    });
    document.querySelectorAll("[data-submissions]").forEach((button) => button.addEventListener("click", () => showSubmissions(button.dataset.submissions, button.dataset.title)));
  } else {
    document.querySelectorAll("[data-submit-assignment]").forEach((form) => form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const id = form.dataset.submitAssignment;
      const content = new FormData(form).get("content");
      const message = form.querySelector(".submission-message");
      try {
        await request(`/api/assignments/${id}/submissions`, { method: "POST", body: { content } });
        message.className = "form-success submission-message";
        message.textContent = "Your response has been submitted.";
        await renderAssignments(main);
      } catch (error) {
        message.className = "form-error submission-message";
        message.textContent = errorText(error);
      }
    }));
  }
}

function renderAssignmentCard(item, admin) {
  if (admin) return `<article class="assignment-card"><div class="assignment-top"><div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.instructions)}</p></div><span class="badge">${Number(item.submission_count)} submitted</span></div><div class="assignment-meta">${item.due_date ? `Due ${escapeHtml(displayDate(item.due_date))}` : "No due date"} · Posted ${escapeHtml(displayDate(item.created_at.slice(0, 10)))}</div><button class="btn btn-secondary btn-small" style="margin-top:12px" data-submissions="${item.id}" data-title="${escapeHtml(item.title)}">Review submissions</button></article>`;
  const submitted = Boolean(item.submission);
  const expired = item.due_date && state.today > item.due_date;
  return `<article class="assignment-card"><div class="assignment-top"><div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.instructions)}</p></div><span class="badge ${submitted ? "submitted" : expired ? "absent" : "not-yet"}">${submitted ? "Submitted" : expired ? "Closed" : "Open"}</span></div><div class="assignment-meta">${item.due_date ? `Due ${escapeHtml(displayDate(item.due_date))}` : "No due date"}${item.submitted_at ? ` · Last submitted ${escapeHtml(displayDate(item.submitted_at.slice(0, 10)))}` : ""}</div>
    ${!expired ? `<form data-submit-assignment="${item.id}"><label class="field"><span class="muted" style="font-size:11px;font-weight:700">${submitted ? "Update your response" : "Your response"}</span><textarea name="content" maxlength="10000" required placeholder="Write your assignment or reflection…">${escapeHtml(item.submission || "")}</textarea></label><div class="submission-message"></div><button class="btn btn-primary btn-small" type="submit">${submitted ? "Update submission" : "Submit response"}</button></form>` : submitted ? `<div class="scan-result good" style="margin-top:12px">${escapeHtml(item.submission)}</div>` : ""}
  </article>`;
}

async function showSubmissions(id, title) {
  const root = document.createElement("div");
  root.className = "modal-backdrop";
  root.innerHTML = `<div class="modal" style="width:min(100%,700px);text-align:left"><h2>${escapeHtml(title)} — submissions</h2><div class="loading">Loading submissions…</div><button class="btn btn-secondary" id="close-submissions">Close</button></div>`;
  document.body.appendChild(root);
  root.addEventListener("click", (event) => {
    if (event.target === root || event.target.id === "close-submissions") root.remove();
  });
  try {
    const submissions = await request(`/api/assignments/${encodeURIComponent(id)}/submissions`);
    const modal = root.firstElementChild;
    modal.querySelector(".loading").outerHTML = submissions.length ? `<div class="table-wrap" style="max-height:55vh;margin:16px 0"><table><thead><tr><th>Student</th><th>Student number</th><th>Section</th><th>Submitted</th><th>Response</th></tr></thead><tbody>${submissions.map((item) => `<tr><td class="person">${escapeHtml(item.full_name)}</td><td>${escapeHtml(item.username)}</td><td>${escapeHtml(item.section_name || "—")}</td><td>${escapeHtml(displayDate(item.submitted_at.slice(0, 10)))}</td><td style="white-space:normal;min-width:220px">${escapeHtml(item.content)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">No submissions yet.</div>`;
  } catch (error) {
    root.querySelector(".loading").textContent = errorText(error);
  }
}

boot();
