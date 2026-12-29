const appRoot = document.getElementById("app");
let skipUnloadConfirmation = false;
const state = {
  user: null,
  csrfToken: "",
  timeZone: "Asia/Manila",
  today: "",
  sessionDate: "",
  activeView: "overview",
  activeSubmissionTab: "assignments",
  studentReportTrigger: null,
  scanner: null,
  scannerResize: null,
  scannerCleanup: null,
  reviewCounts: null,
  demoAccountsAvailable: {},
  storageWarning: "",
  demoSessionRole: ""
};

window.addEventListener("beforeunload", (event) => {
  if (skipUnloadConfirmation) return;
  event.preventDefault();
  event.returnValue = "Are you sure you want to reload the page?";
});

// ---------- Theme ----------
function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function themeToggleMarkup(extraClass = "") {
  const dark = currentTheme() === "dark";
  return `<button type="button" class="theme-toggle ${extraClass}" data-theme-toggle aria-pressed="${dark}" aria-label="Switch to ${dark ? "light" : "dark"} mode" title="Switch to ${dark ? "light" : "dark"} mode"><span class="theme-toggle-icon" aria-hidden="true">${dark ? icons.sun : icons.moon}</span><span class="theme-toggle-label">${dark ? "Light" : "Dark"}</span></button>`;
}

// The theme choice belongs to the signed-in workspace; sign-in screens always use the light look.
function savedTheme() {
  let theme = null;
  try { theme = localStorage.getItem("nstp-theme"); } catch {}
  if (theme === "light" || theme === "dark") return theme;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#0e1411" : "#14261f");
}

function setTheme(theme) {
  const root = document.documentElement;
  root.classList.add("theme-switching");
  applyTheme(theme);
  try { localStorage.setItem("nstp-theme", theme); } catch {}
  document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
    const extra = [...button.classList].filter((name) => name !== "theme-toggle").join(" ");
    button.outerHTML = themeToggleMarkup(extra);
  });
  clearTimeout(setTheme.timer);
  setTheme.timer = setTimeout(() => root.classList.remove("theme-switching"), 320);
}

document.addEventListener("click", (event) => {
  if (event.target.closest("[data-theme-toggle]")) setTheme(currentTheme() === "dark" ? "light" : "dark");
});
document.querySelector('meta[name="theme-color"]')?.setAttribute("content", currentTheme() === "dark" ? "#0e1411" : "#14261f");

// ---------- Page-change progress bar ----------
function routeProgressBar() {
  let bar = document.querySelector(".route-progress");
  if (!bar) {
    bar = document.createElement("div");
    bar.className = "route-progress";
    bar.setAttribute("aria-hidden", "true");
    document.body.appendChild(bar);
  }
  return bar;
}

function startRouteProgress() {
  const bar = routeProgressBar();
  bar.classList.remove("active", "done");
  void bar.offsetWidth;
  bar.classList.add("active");
}

function finishRouteProgress() {
  const bar = routeProgressBar();
  bar.classList.remove("active");
  bar.classList.add("done");
}

function viewSkeletonMarkup() {
  return `<div class="view-skeleton" role="status"><span class="sr-only">Loading…</span>
    <div class="skeleton-block sk-eyebrow"></div><div class="skeleton-block sk-title"></div><div class="skeleton-block sk-text"></div>
    <div class="sk-cards">${'<div class="skeleton-block sk-card"></div>'.repeat(4)}</div>
    <div class="sk-panel"><div class="skeleton-block sk-line w30"></div><div class="skeleton-block sk-line w95"></div><div class="skeleton-block sk-line w80"></div><div class="skeleton-block sk-line w95"></div><div class="skeleton-block sk-line w60"></div></div>
  </div>`;
}

function reloadApp() {
  skipUnloadConfirmation = true;
  window.location.reload();
}

// Line icons (24×24, drawn with the current text color) for the menu, shortcuts, and theme toggle.
function svgIcon(paths) {
  return `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths}</svg>`;
}

const iconPaths = {
  overview: `<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>`,
  attendance: `<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="m9 16 2 2 4-4"/>`,
  scanner: `<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 8v8M10 8v8M14 8v8M17 8v8"/>`,
  schedule: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
  permissions: `<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M17 6l3 3M14.5 8.5l2 2"/>`,
  roster: `<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>`,
  sections: `<path d="m12 2 9 5-9 5-9-5 9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>`,
  submissions: `<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6M9 16h4"/>`,
  programs: `<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>`,
  audit: `<path d="M3 12a9 9 0 1 0 2.64-6.36L3 8.27"/><path d="M3 3v5.27h5.27"/><path d="M12 7v5l4 2"/>`,
  sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>`,
  moon: `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`,
  download: `<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>`,
  upload: `<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M5 21h14"/>`,
  logout: `<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>`,
  transfer: `<path d="M4 8h14"/><path d="m14 4 4 4-4 4"/><path d="M20 16H6"/><path d="m10 12-4 4 4 4"/>`,
  lock: `<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>`,
  more: `<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>`,
  close: `<path d="M18 6 6 18M6 6l12 12"/>`,
  arrowUp: `<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>`
};

// NSTP programs and the student categories under them (the server applies the same rules).
const programList = ["CWTS", "LTS", "ROTC"];
const programFullNames = { CWTS: "Civic Welfare Training Service", LTS: "Literacy Training Service", ROTC: "Reserve Officers' Training Corps" };
function setProgramList(programs) {
  if (!programs?.length) return;
  programList.splice(0, programList.length, ...programs.map((item) => item.code));
  for (const { code, name } of programs) programFullNames[code] = name;
}

function sectionPrograms(section) {
  return programList.map((code) => section.programCounts?.[code] ?? section[code.toLowerCase()] ?? 0);
}

const studentCategoryList = [
  { name: "Sports", programs: ["CWTS", "ROTC"] },
  { name: "Catechism", programs: ["LTS"] },
  { name: "Socio-cultural", programs: ["CWTS"] },
  { name: "Working student", programs: ["CWTS"] }
];
const studentCategoryNames = studentCategoryList.map((item) => item.name);

function categoryPrograms(category) {
  return studentCategoryList.find((item) => item.name === category)?.programs || null;
}

function programOptions(selected = "CWTS") {
  return programList.map((program) => `<option value="${program}" ${program === selected ? "selected" : ""}>${program}</option>`).join("");
}

function categoryOptions(selected = "") {
  return `<option value="">None</option>${studentCategoryList.map((item) => `<option value="${escapeHtml(item.name)}" ${item.name === selected ? "selected" : ""}>${escapeHtml(item.name)} (${item.programs.join(", ")})</option>`).join("")}`;
}

// Keeps a program drop-down and a category drop-down in step: choosing Catechism switches the
// program to LTS (Sports from LTS to CWTS), and choosing a program the category does not allow
// clears the category.
function linkCategoryToProgram(form) {
  const program = form.querySelector("select[name='program']");
  const category = form.querySelector("select[name='category']");
  if (!program || !category) return;
  category.addEventListener("change", () => {
    const allowed = categoryPrograms(category.value);
    if (allowed && !allowed.includes(program.value)) program.value = allowed[0];
  });
  program.addEventListener("change", () => {
    const allowed = categoryPrograms(category.value);
    if (allowed && !allowed.includes(program.value)) category.value = "";
  });
}

function programLabel(student) {
  const program = student.program || "CWTS";
  return student.category ? `${program} · ${student.category}` : program;
}

const icons = {
  overview: svgIcon(iconPaths.overview),
  attendance: svgIcon(iconPaths.attendance),
  scanner: svgIcon(iconPaths.scanner),
  schedule: svgIcon(iconPaths.schedule),
  permissions: svgIcon(iconPaths.permissions),
  roster: svgIcon(iconPaths.roster),
  sections: svgIcon(iconPaths.sections),
  submissions: svgIcon(iconPaths.submissions),
  assignments: svgIcon(iconPaths.submissions),
  excuses: svgIcon(iconPaths.submissions),
  letters: svgIcon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>'),
  programs: svgIcon(iconPaths.programs),
  audit: svgIcon(iconPaths.audit),
  sun: svgIcon(iconPaths.sun),
  moon: svgIcon(iconPaths.moon),
  download: svgIcon(iconPaths.download),
  upload: svgIcon(iconPaths.upload),
  logout: svgIcon(iconPaths.logout),
  transfer: svgIcon(iconPaths.transfer),
  lock: svgIcon(iconPaths.lock),
  more: svgIcon(iconPaths.more),
  close: svgIcon(iconPaths.close),
  arrowUp: svgIcon(iconPaths.arrowUp)
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

async function request(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body instanceof FormData) {
    await validateUpload(options.body);
    delete headers["Content-Type"];
  } else if (options.body && typeof options.body !== "string") {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(options.body);
  }
  if (options.method && options.method !== "GET" && state.csrfToken) {
    headers["X-CSRF-Token"] = state.csrfToken;
  }
  // Never leave the page waiting forever on a stalled connection; uploads get longer on slow networks.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.body instanceof FormData ? 120000 : 30000);
  let response;
  try {
    response = await fetch(url, { ...options, headers, credentials: "same-origin", signal: controller.signal });
  } catch (error) {
    throw new Error(error.name === "AbortError"
      ? "The server took too long to respond. Check your connection and try again."
      : "Unable to reach the server. Check your connection and try again.");
  } finally {
    clearTimeout(timeout);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const failure = new Error(data.error || (response.status === 413
      ? "Upload too large. Choose smaller files and try again." : "Request failed. Please try again."));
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

// NSTP sessions are held on Saturdays: admin attendance dates are always Saturdays.
function isSaturday(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(date)) && new Date(`${date}T12:00:00Z`).getUTCDay() === 6;
}

function shiftDays(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function saturdayOnOrBefore(date) {
  return shiftDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 1) % 7));
}

// The closest Saturday: Sunday to Tuesday go back to the Saturday before, Wednesday to Friday go
// ahead to the coming Saturday.
function nearestSaturday(date) {
  const since = (new Date(`${date}T12:00:00Z`).getUTCDay() + 1) % 7;
  return since <= 3 ? shiftDays(date, -since) : shiftDays(date, 7 - since);
}

function longDate(date) {
  return new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" })
    .format(new Date(`${date}T12:00:00Z`));
}

// Turns a date field into a Saturday picker: the calendar offers Saturdays only (step of 7 days from
// a Saturday), a typed weekday normally moves to the nearest Saturday, and arrow buttons step a week at a time.
// Call it before adding the field's own change handler, so that handler sees the Saturday.
function makeSaturdayOnly(input, { snap = true } = {}) {
  if (!input || input.dataset.saturdayOnly) return;
  input.dataset.saturdayOnly = "true";
  input.min = "2000-01-01";
  input.step = "7";
  input.title = "NSTP sessions are held on Saturdays.";
  input.addEventListener("change", () => {
    if (!snap || !input.value || isSaturday(input.value)) return;
    const moved = nearestSaturday(input.value);
    input.value = moved;
    showToast(`Sessions are on Saturdays, so the date was set to ${longDate(moved)}.`);
  });
  const wrap = document.createElement("span");
  wrap.className = "saturday-picker";
  const step = (days, label, path) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "saturday-step";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.innerHTML = svgIcon(path);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      const base = isSaturday(input.value) ? input.value : saturdayOnOrBefore(input.value || state.today);
      input.value = shiftDays(base, days);
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    return button;
  };
  input.parentNode.insertBefore(wrap, input);
  const previous = step(-7, "Previous Saturday", '<path d="m15 18-6-6 6-6"/>');
  const next = step(7, "Next Saturday", '<path d="m9 18 6-6-6-6"/>');
  wrap.append(previous, input, next);
  const updateBounds = () => {
    const base = saturdayOnOrBefore(input.value || state.today);
    previous.disabled = shiftDays(base, -7) < input.min;
    next.disabled = Boolean(input.max && shiftDays(base, 7) > input.max);
  };
  input.addEventListener("change", updateBounds);
  updateBounds();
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
    student.attendance === "not enrolled" ? "not-enrolled" :
    student.attendance === "no session" ? "no-session" : student.attendance;
}

function renderStartupError(error) {
  applyTheme("light");
  appRoot.innerHTML = `<section class="auth-wrap"><div class="auth-card"><div class="brand-mark">NSTP</div><h1>Attendance portal</h1><p>${escapeHtml(errorText(error))}</p><button class="btn btn-primary" onclick="reloadApp()">Try again</button></div></section>`;
}

async function boot() {
  try {
    const setupToken = new URLSearchParams(window.location.search).get("token");
    if (window.location.pathname === "/reset-password" && setupToken) {
      return renderPasswordSetup(setupToken);
    }
    const setup = await request("/api/setup");
    state.demoAccountsAvailable = setup.demoAccountsAvailable || {};
    state.storageWarning = setup.storageWarning || "";
    if (setup.setupRequired) return renderSetup();
    const navigation = performance.getEntriesByType("navigation")[0];
    if (navigation && navigation.type === "back_forward") {
      await requireLoginAfterHistoryNavigation();
      return;
    }
    if (sessionStorage.getItem("nstp-require-login") === "true") return renderLogin();
    const signInPending = sessionStorage.getItem("nstp-signin-pending") === "true";
    sessionStorage.removeItem("nstp-signin-pending");
    let data;
    try {
      data = await request("/api/me");
    } catch (error) {
      if (error.status !== 401) throw error;
      renderLogin();
      if (signInPending) {
        document.getElementById("demo-login-error").textContent =
          "You were signed in, but the server could not keep the session. Please try again.";
      }
      return;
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
    setProgramList(data.programs);
    // Start every sign-in on Overview. Refreshes can restore an authorized module.
    const requestedView = signInPending ? "overview" : normalizePortalView(window.location.hash.slice(1));
    state.activeView = availablePortalViews().includes(requestedView) ? requestedView : "overview";
    window.history.replaceState(
      { view: state.activeView },
      "",
      `${window.location.pathname}${window.location.search}#${state.activeView}`
    );
    state.demoSessionRole = sessionStorage.getItem("demo-session-role") || "";
    const clock = await request("/api/today");
    state.today = clock.date;
    state.sessionDate = clock.date;
    state.schoolYear = clock.schoolYear;
    state.schoolYears = Array.isArray(clock.schoolYears) ? clock.schoolYears : [clock.schoolYear].filter(Boolean);
    const savedYear = Number(sessionStorage.getItem("nstp-school-year"));
    state.viewSchoolYear = state.schoolYears.includes(savedYear) ? savedYear : state.schoolYear;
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
  applyTheme("light");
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
            <label class="field">Email<input name="email" type="email" required maxlength="254" autocomplete="email"></label>
          </div>
          <p class="subtle">Use your email to sign in. Choose a password with at least 10 characters.</p>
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

function renderPasswordSetup(token) {
  applyTheme("light");
  appRoot.innerHTML = `<section class="auth-wrap"><div class="auth-card">
    <div class="brand-mark">NSTP</div><div class="eyebrow" style="margin-top:24px">Account security</div>
    <h1>Set your password</h1><p>Choose a password with at least 10 characters. This link can be used once.</p>
    <form id="password-setup-form"><div class="field"><label for="setup-password">New password</label><input id="setup-password" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="200" required></div>
      <div id="password-setup-message" class="form-error" role="alert"></div><button class="btn btn-primary btn-block" type="submit">Set password</button>
    </form>
  </div></section>`;
  document.getElementById("password-setup-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    const message = document.getElementById("password-setup-message");
    message.textContent = "";
    try {
      await request("/api/setup-password", { method: "POST", body: { token, password } });
      window.history.replaceState({ screen: "login" }, "", "/");
      renderLogin();
      const loginError = document.getElementById("login-error");
      loginError.className = "form-success";
      loginError.textContent = "Password set. You can now sign in.";
    } catch (error) {
      message.textContent = errorText(error);
    }
  });
}

function renderLogin() {
  collapsedGroups.clear();
  sidebarPreferences.clear();
  state.user = null;
  state.reviewCounts = null;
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
  ];
  applyTheme("light");
  appRoot.innerHTML = `
    <section class="auth-wrap signin-wrap">
      <div class="signin-campus">
        <div class="signin-identity">
          <img class="signin-logo" src="/nstp-seal.webp" alt="NSTP" width="64" height="64">
          <div>
            <strong>Notre Dame of Marbel University</strong>
            <span>National Service Training Program</span>
          </div>
        </div>
        <div class="signin-caption">
          <div class="signin-brand">Attendance <em>Portal</em></div>
          <div class="signin-programs"><span>CWTS</span><span>LTS</span><span>ROTC</span></div>
        </div>
      </div>
      <div class="auth-card">
        <header class="signin-head">
          <h1>Welcome <span class="signin-accent">back<svg aria-hidden="true" viewBox="0 0 140 16" preserveAspectRatio="none"><path d="M2 13C30 4 93 -1 135 6Q142 8 137 10C94 6 52 8 3 15Q0 15 2 13Z"/></svg></span></h1>
          <p class="signin-sub">Sign in to your NSTP account.</p>
        </header>
        ${state.storageWarning ? `<div class="storage-warning" role="status">${escapeHtml(state.storageWarning)}</div>` : ""}
        <form id="login-form">
          <div class="field">
            <label for="login-username">Email or username</label>
            <input id="login-username" name="username" autocomplete="username" placeholder="Enter your email or username" required>
          </div>
          <div class="field">
            <div class="password-label"><label for="login-password">Password</label>
              <button id="login-help" type="button" aria-expanded="false" aria-controls="reset-help">Forgot password?</button>
            </div>
            <input id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Enter your password" required>
            <button id="password-toggle" type="button" aria-controls="login-password" aria-label="Show password">Show</button>
          </div>
          <p id="reset-help" hidden>Ask the NSTP administrator to reset your password. Provide your registered email or username. Never share your password.</p>
          <div id="login-error" class="form-error" role="alert"></div>
          <button class="btn btn-primary btn-block" type="submit">Log In</button>
        </form>
        <div class="demo-login" role="group" aria-labelledby="demo-title" aria-describedby="demo-note">
          <strong id="demo-title">Quick demo login</strong>
          <div class="demo-buttons">${demoRoles.map(([role, label]) => `
            <button class="btn btn-secondary btn-block" data-demo-role="${role}" type="button" aria-label="Quick login as ${label}">${label}</button>`).join("")}
          </div>
          <p id="demo-note">
            <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.5"/></svg>
            Demo accounts can change live data.
          </p>
          <div id="demo-login-error" class="form-error" role="alert"></div>
        </div>
        <div id="history-return-error" class="form-error" role="alert"></div>
        <div class="auth-foot"><strong>Need an account?</strong> Contact your NSTP administrator.</div>
      </div>
    </section>`;
  const password = document.getElementById("login-password");
  document.getElementById("password-toggle").addEventListener("click", ({ currentTarget }) => {
    const show = password.type === "password";
    password.type = show ? "text" : "password";
    currentTarget.textContent = show ? "Hide" : "Show";
    currentTarget.setAttribute("aria-label", show ? "Hide password" : "Show password");
  });
  document.getElementById("login-help").addEventListener("click", ({ currentTarget }) => {
    const help = document.getElementById("reset-help");
    help.hidden = !help.hidden;
    currentTarget.setAttribute("aria-expanded", String(!help.hidden));
  });
  document.getElementById("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const error = document.getElementById("login-error");
    const submit = event.currentTarget.querySelector('[type="submit"]');
    submit.setAttribute("aria-busy", "true");
    submit.textContent = "Signing in…";
    error.textContent = "";
    try {
      await request("/api/login", { method: "POST", body: fields });
      sessionStorage.removeItem("nstp-require-login");
      sessionStorage.removeItem("demo-session");
      sessionStorage.removeItem("demo-session-role");
      sessionStorage.setItem("nstp-signin-pending", "true");
      reloadApp();
    } catch (failure) {
      submit.removeAttribute("aria-busy");
      submit.textContent = "Log In";
      error.textContent = errorText(failure);
    }
  });
  document.querySelectorAll("[data-demo-role]").forEach((button) => button.addEventListener("click", async () => {
    const buttons = [...document.querySelectorAll("[data-demo-role]")];
    buttons.forEach((item) => { item.disabled = true; });
    button.setAttribute("aria-busy", "true");
    const error = document.getElementById("demo-login-error");
    error.textContent = "";
    try {
      await request("/api/demo-login", { method: "POST", body: { role: button.dataset.demoRole } });
      sessionStorage.removeItem("nstp-require-login");
      sessionStorage.removeItem("demo-session");
      sessionStorage.setItem("demo-session-role", button.dataset.demoRole);
      sessionStorage.setItem("nstp-signin-pending", "true");
      reloadApp();
    } catch (failure) {
      button.removeAttribute("aria-busy");
      buttons.forEach((item) => { item.disabled = false; });
      error.textContent = errorText(failure);
    }
  }));
}

function portalNavigation() {
  const admin = state.user.role === "admin";
  return [
    ["overview", "Overview"],
    ["attendance", "Attendance"],
    ...(admin ? [["schedule", "Session times"], ["roster", "User management"], ["sections", "Sections"], ["permissions", "Scanner permissions"]] : []),
    ...(state.user.role === "facilitator" ? [["roster", "My section"], ["permissions", "Scanner permissions"]] : []),
    ...(state.user.role === "facilitator" && state.user.sectionId ? [["scanner", "Attendance scanner"]] : []),
    ...(state.user.role === "student" && state.user.canScan ? [["scanner", "Attendance scanner"]] : []),
    ...(admin || state.user.role === "facilitator" ? [["programs", "Programs"]] : []),
    ["submissions", "Assignments"],
    ["letters", "Excuse letters"],
    ...(state.user.role === "student" ? [["transfer", "Program transfer"]] : []),
    ...(admin ? [["transfer", "Program transfers"]] : []),
    ...(admin ? [["audit", "Audit history"]] : [])
  ];
}

const navigationGroups = [
  ["Main", ["overview", "attendance", "scanner", "schedule"]],
  ["Management", ["roster", "sections", "programs", "permissions"]],
  ["Academics", ["submissions", "letters", "transfer"]],
  ["System", ["audit"]]
];

function groupedNavigation(nav) {
  const grouped = navigationGroups
    .map(([label, views]) => [label, views.map((view) => nav.find(([key]) => key === view)).filter(Boolean)])
    .filter(([, items]) => items.length);
  const placed = new Set(grouped.flatMap(([, items]) => items.map(([key]) => key)));
  const rest = nav.filter(([key]) => !placed.has(key));
  return rest.length ? [...grouped, ["More", rest]] : grouped;
}

// Phones get a bottom bar with the most used modules; the rest open from "More".
function bottomNavigation(nav) {
  if (nav.length <= 5) return { primary: nav, more: [] };
  const preferred = ["overview", "attendance", "scanner", "roster", "submissions"];
  const primary = preferred.map((view) => nav.find(([key]) => key === view)).filter(Boolean).slice(0, 4);
  return { primary, more: nav.filter((item) => !primary.includes(item)) };
}

const collapsedGroups = new Set();
// Keep the user's choice for each layout when resizing or rotating a device.
const narrowWorkspace = matchMedia("(max-width: 1100px)");
const bottomNavigationWidth = matchMedia("(max-width: 850px)");
const sidebarPreferences = new Map();
function compactSidebar() {
  return sidebarPreferences.get(narrowWorkspace.matches) ?? narrowWorkspace.matches;
}
narrowWorkspace.addEventListener("change", () => {
  document.querySelector(".module-sidebar")?.dispatchEvent(new Event("layoutchange"));
});
bottomNavigationWidth.addEventListener("change", () => {
  if (bottomNavigationWidth.matches) return;
  document.querySelector(".more-sheet.open .more-sheet-close")?.click();
  document.querySelector(".module-sidebar")?.dispatchEvent(new Event("layoutchange"));
});

function sidebarToggleLabel() {
  return compactSidebar() ? "Expand sidebar" : "Collapse sidebar";
}

// Keep the menu usable even when counts are slow or unavailable.
let navigationCountRun = 0;
async function refreshNavigationCounts() {
  const user = state.user;
  if (!user || !document.querySelector(".module-sidebar")) return;
  const run = ++navigationCountRun;
  let counts;
  try {
    counts = await request("/api/navigation-counts");
  } catch {
    counts = {};
  }
  if (run !== navigationCountRun || user !== state.user) return;
  state.reviewCounts = { user, counts };
  renderReviewLinks();
  document.querySelectorAll("[data-badge-for]").forEach((badge) => {
    const button = badge.closest("button");
    const total = badge.dataset.badgeFor.split(" ").reduce((sum, key) => sum + Number(counts[key] || 0), 0);
    const label = button.dataset.label;
    const description = user.role === "student" ? "awaiting submission" : "awaiting review";
    const title = total ? `${label}, ${total} ${description}` : label;
    badge.textContent = total > 99 ? "99+" : total ? String(total) : "";
    button.setAttribute("aria-label", title);
    if (button.matches(".nav-item")) button.title = title;
  });
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshNavigationCounts();
});

function navigationMarkup(nav) {
  // Admins open the scanner from Attendance, without a separate menu entry.
  const current = state.activeView === "scanner" && !nav.some(([key]) => key === "scanner")
    ? "attendance" : state.activeView;
  const grouped = groupedNavigation(nav);
  const badge = (keys) => `<span aria-hidden="true" class="nav-count" data-badge-for="${keys.join(" ")}"></span>`;
  const attributes = (key, label) => `data-view="${key}" data-label="${escapeHtml(label)}"
    aria-label="${escapeHtml(label)}"${key === current ? ` aria-current="${key === state.activeView ? "page" : "location"}"` : ""}`;
  const item = ([key, label]) => `
    <button type="button" class="nav-item${key === current ? " active" : ""}" ${attributes(key, label)} title="${escapeHtml(label)}">
      <span class="nav-icon" aria-hidden="true">${icons[key] || icons.more}</span>
      <span class="module-label">${escapeHtml(label)}</span>${badge([key])}
    </button>`;
  const groups = grouped.map(([label, items], index) => {
    if (items.some(([key]) => key === current)) collapsedGroups.delete(label);
    return `<div class="module-group">
      <button type="button" class="module-heading" data-group="${label}" data-label="${label}"
        aria-expanded="${!collapsedGroups.has(label)}" aria-controls="modules-${index}">
        ${label}${badge(items.map(([key]) => key))}${svgIcon('<path d="m6 9 6 6 6-6"/>')}
      </button>
      <div id="modules-${index}" class="module-links">${items.map(item).join("")}</div>
    </div>`;
  }).join("");
  const { primary, more } = bottomNavigation(nav);
  const moreActive = more.some(([key]) => key === current);
  const bottomItem = ([key, label]) => `
    <button type="button" class="bottom-nav-item${key === current ? " active" : ""}" ${attributes(key, label)}>
      <span class="bottom-nav-icon" aria-hidden="true">${icons[key]}${badge([key])}</span>
      <span class="bottom-nav-label">${escapeHtml(shortNavLabel(key, label))}</span>
    </button>`;
  const sheetItem = ([key, label]) => `
    <button type="button" class="more-sheet-item${key === current ? " active" : ""}" ${attributes(key, label)}>
      <span class="more-sheet-icon" aria-hidden="true">${icons[key]}</span>
      <span>${escapeHtml(label)}</span>${badge([key])}
      ${key === current ? `<span class="more-sheet-current">Current</span>` : ""}
    </button>`;
  return {
    sidebar: `<nav class="module-sidebar${compactSidebar() ? " is-compact" : ""}" aria-label="${escapeHtml(state.user.role)} workspace">
      <div class="sidebar-head"><span class="module-label">Modules</span>
        <button type="button" class="sidebar-toggle" aria-label="${sidebarToggleLabel()}" title="${sidebarToggleLabel()}" aria-expanded="${!compactSidebar()}" aria-controls="module-list">
          ${svgIcon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/><path class="sidebar-arrow" d="m16 9-3 3 3 3"/>')}
        </button>
      </div>
      <div class="module-list" id="module-list">${groups}</div>
    </nav>`,
    bottom: `<nav class="bottom-nav" aria-label="Quick navigation">
      ${primary.map(bottomItem).join("")}
      ${more.length ? `<button type="button" class="bottom-nav-item${moreActive ? " active" : ""}" data-more-open data-label="More modules" aria-haspopup="dialog" aria-expanded="false">
        <span class="bottom-nav-icon" aria-hidden="true">${icons.more}${badge(more.map(([key]) => key))}</span>
        <span class="bottom-nav-label">More</span>
      </button>` : ""}
    </nav>
    ${more.length ? `<div class="more-sheet" data-more-sheet hidden>
      <div class="more-sheet-backdrop" data-more-close></div>
      <div class="more-sheet-panel" role="dialog" aria-modal="true" aria-labelledby="more-sheet-title">
        <div class="more-sheet-handle" aria-hidden="true"></div>
        <div class="more-sheet-head"><h2 id="more-sheet-title">All modules</h2>
          <button type="button" class="more-sheet-close" data-more-close aria-label="Close">${icons.close}</button>
        </div>
        ${grouped.map(([label, items]) => `<div class="more-sheet-group">
          <div class="more-sheet-label">${label}</div>${items.map(sheetItem).join("")}
        </div>`).join("")}
      </div>
    </div>` : ""}`
  };
}

function shortNavLabel(key, label) {
  return { letters: "Letters", transfer: "Transfer", roster: state.user.role === "admin" ? "Users" : "Section", scanner: "Scanner", submissions: "Assignments", schedule: "Sessions", programs: "Programs", permissions: "Access", audit: "Audit" }[key] || label;
}

function bindNavigationExtras() {
  const sidebar = document.querySelector(".module-sidebar");
  const list = sidebar.querySelector(".module-list");
  const toggle = sidebar.querySelector(".sidebar-toggle");
  const active = list.querySelector(".nav-item.active");
  const revealActive = () => {
    if (!active) return;
    const bounds = list.getBoundingClientRect();
    const row = active.getBoundingClientRect();
    if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom + 8;
    else if (row.top < bounds.top) list.scrollTop -= bounds.top - row.top + 8;
  };
  const setExpanded = (heading, expanded) => {
    heading.setAttribute("aria-expanded", String(expanded));
    if (expanded) collapsedGroups.delete(heading.dataset.group);
    else collapsedGroups.add(heading.dataset.group);
  };
  list.querySelectorAll(".module-heading").forEach((heading) => {
    heading.addEventListener("click", () => setExpanded(heading, collapsedGroups.has(heading.dataset.group)));
  });
  const updateSidebar = () => {
    const compact = compactSidebar();
    sidebar.classList.toggle("is-compact", compact);
    toggle.title = sidebarToggleLabel();
    toggle.setAttribute("aria-label", toggle.title);
    toggle.setAttribute("aria-expanded", String(!compact));
    if (!compact && active) setExpanded(active.closest(".module-group").querySelector(".module-heading"), true);
    revealActive();
  };
  sidebar.addEventListener("layoutchange", updateSidebar);
  toggle.addEventListener("click", () => {
    sidebarPreferences.set(narrowWorkspace.matches, !compactSidebar());
    updateSidebar();
  });
  revealActive();

  const sheet = document.querySelector("[data-more-sheet]");
  const opener = document.querySelector("[data-more-open]");
  if (sheet && opener) {
    const first = sheet.querySelector("button");
    const last = sheet.querySelector(".more-sheet-group:last-child .more-sheet-item:last-child");
    const close = () => {
      sheet.classList.remove("open");
      opener.setAttribute("aria-expanded", "false");
      setTimeout(() => { if (!sheet.classList.contains("open")) sheet.hidden = true; }, reduceMotion() ? 0 : 220);
      opener.focus();
    };
    sheet.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
      if (event.key !== "Tab") return;
      if (event.shiftKey && event.target === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && event.target === last) {
        event.preventDefault();
        first.focus();
      }
    });
    opener.addEventListener("click", () => {
      sheet.hidden = false;
      requestAnimationFrame(() => sheet.classList.add("open"));
      opener.setAttribute("aria-expanded", "true");
      first.focus({ preventScroll: true });
    });
    sheet.querySelectorAll("[data-more-close], [data-view]").forEach((button) => button.addEventListener("click", close));
  }
}

// A small "back to top" button for long pages.
function setupBackToTop() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "back-to-top";
  button.setAttribute("aria-label", "Back to top");
  button.title = "Back to top";
  button.innerHTML = icons.arrowUp;
  button.addEventListener("click", () => window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  document.body.appendChild(button);
  const update = () => button.classList.toggle("visible", Boolean(state.user) && window.scrollY > 700);
  window.addEventListener("scroll", update, { passive: true });
  update();
}

async function renderPortal() {
  const nav = portalNavigation();
  if (!availablePortalViews().includes(state.activeView)) state.activeView = "overview";
  const navMarkup = navigationMarkup(nav);
  state.studentReportTrigger = null;
  applyTheme(savedTheme());
  appRoot.innerHTML = `
    <header class="topbar">
      <div class="topbar-row">
      <div class="brand"><img class="brand-logo" src="/nstp-seal.webp" alt="NSTP logo"><div><div class="brand-title">NSTP Attendance</div><div class="brand-caption">Notre Dame of Marbel University</div></div></div>
      <div class="account">${themeToggleMarkup()}<div><div class="account-name">${escapeHtml(state.user.fullName)}</div><div class="role-pill">${escapeHtml(state.user.role)}</div></div><button id="logout" class="btn btn-secondary btn-small" aria-label="Sign out">${icons.logout}<span>Sign out</span></button></div>
      </div>
    </header>
    ${state.user.role === "student" && !state.user.sectionId ? `<div class="section-assignment-banner">Your account does not have a section yet. Contact an NSTP facilitator or administrator to have one assigned.</div>` : ""}
    <div class="workspace">
      ${navMarkup.sidebar}
      <div class="layout">
        ${schoolYearBarMarkup()}
        <div class="main-stage is-loading"><section id="main-content" class="main-content"></section>${viewSkeletonMarkup()}</div>
      </div>
    </div>
    <div id="student-report-modal-root"></div>
    ${navMarkup.bottom}`;
  bindNavigationExtras();
  refreshNavigationCounts();
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.view === "submissions") state.activeSubmissionTab = "assignments";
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
  document.querySelectorAll("[data-subtab]").forEach((button) => button.addEventListener("click", () => {
    state.activeSubmissionTab = button.dataset.subtab;
    switchView("submissions").catch((error) => console.error(error));
  }));
  bindSchoolYearBar();
  // Signing out asks for a final confirmation first; nothing changes if it is cancelled.
  document.getElementById("logout").addEventListener("click", () => {
    openFormModal({
      title: "Sign out",
      description: "Are you sure you want to log out?",
      fields: "",
      submitLabel: "Yes, log out",
      onSubmit: signOut
    });
  });
  await renderView();
}

const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, reduceMotion() ? 0 : ms));

async function signOut(values, form) {
  const submit = form?.querySelector('button[type="submit"]');
  const label = submit?.textContent;
  if (submit) submit.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span>Logging out…`;
  try {
    await signOutRequest();
  } catch (error) {
    if (submit) submit.textContent = label;
    throw error;
  }
  // The workspace fades away, then the login page fades in with its card rising into place.
  document.body.classList.add("signing-out");
  await pause(360);
  renderLogin();
  document.body.classList.remove("signing-out");
  appRoot.querySelector(".auth-wrap")?.classList.add("auth-enter");
}

async function signOutRequest() {
  try {
    await releaseCameraScanner();
  } catch (error) {
    throw new Error(`Unable to stop camera: ${errorText(error)}`);
  }
  try {
    await request("/api/logout", { method: "POST" });
  } catch (error) {
    throw new Error(`Unable to sign out: ${errorText(error)}`);
  }
  state.user = null;
  state.csrfToken = "";
  sessionStorage.setItem("nstp-require-login", "true");
  sessionStorage.removeItem("demo-session");
  sessionStorage.removeItem("demo-session-role");
  state.demoSessionRole = "";
}

let viewRenderCount = 0;
const minimumViewLoadingMs = 100;

// Shows a skeleton of the page and a progress bar while the page loads (at least briefly, so the change
// is visible), then fades the page in.
async function renderView() {
  const main = document.getElementById("main-content");
  if (!main) return;
  const run = ++viewRenderCount;
  const stage = main.closest(".main-stage");
  stage?.classList.add("is-loading");
  main.classList.remove("view-enter");
  main.innerHTML = `<div class="loading view-placeholder"></div>`;
  startRouteProgress();
  const minimumTime = new Promise((resolve) => setTimeout(resolve, minimumViewLoadingMs));
  const renderers = {
    overview: renderOverview,
    attendance: renderAttendance,
    scanner: renderScanner,
    schedule: renderSessionSchedule,
    roster: renderRoster,
    sections: renderSections,
    permissions: renderScannerPermissions,
    submissions: renderSubmissions,
    letters: renderExcuses,
    programs: renderPrograms,
    transfer: renderProgramTransfer,
    audit: renderAudit
  };
  try {
    if (["programs", "roster", "transfer", "schedule", "overview"].includes(state.activeView)) {
      const programs = await request("/api/programs");
      if (run !== viewRenderCount) return;
      setProgramList(programs);
    }
    await renderers[state.activeView]?.(main);
  } catch (error) {
    main.innerHTML = `<div class="panel form-error">${escapeHtml(errorText(error))}</div>`;
  }
  await minimumTime;
  if (run !== viewRenderCount) return;
  stage?.classList.remove("is-loading");
  void main.offsetWidth;
  main.classList.add("view-enter");
  finishRouteProgress();
}

function heading(title, description, context = "") {
  return `<div class="page-heading"><div>${context ? `<div class="page-context">${escapeHtml(context)}</div>` : ""}<h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div></div>`;
}

function bindStudentReportLinks(container) {
  container.querySelectorAll("[data-student-report]").forEach((button) => button.addEventListener("click", () => {
    showStudentReport(Number(button.dataset.studentReport), button);
  }));
}

async function showStudentReport(studentId, trigger) {
  const root = document.getElementById("student-report-modal-root");
  if (!root) return;
  const requestId = Number(root.dataset.requestId || 0) + 1;
  root.dataset.requestId = String(requestId);
  state.studentReportTrigger = trigger;
  root.innerHTML = `<div class="modal-backdrop student-report-backdrop" id="student-report-backdrop">
    <section class="modal student-report-modal" role="dialog" aria-modal="true" aria-labelledby="student-report-modal-title">
      <div class="student-report-modal-head"><h2 id="student-report-modal-title">Student profile</h2><button type="button" class="btn btn-secondary btn-small" id="close-student-report">Close</button></div>
      <div id="student-report-modal-content" class="loading" aria-live="polite">Loading student report…</div>
    </section>
  </div>`;
  const close = () => closeStudentReportModal();
  document.getElementById("close-student-report").addEventListener("click", close);
  document.getElementById("student-report-backdrop").addEventListener("click", (event) => {
    if (event.target.id === "student-report-backdrop") close();
  });
  document.getElementById("close-student-report").focus();
  try {
    const report = await request(`/api/users/${encodeURIComponent(studentId)}/report`);
    if (!root.isConnected || root.dataset.requestId !== String(requestId)) return;
    const content = document.getElementById("student-report-modal-content");
    content.className = "student-report-content";
    content.innerHTML = studentReportContent(report);
  } catch (error) {
    if (!root.isConnected || root.dataset.requestId !== String(requestId)) return;
    const content = document.getElementById("student-report-modal-content");
    content.className = "form-error";
    content.setAttribute("role", "alert");
    content.textContent = `Unable to load student report: ${errorText(error)}`;
  }
}

function closeStudentReportModal() {
  const root = document.getElementById("student-report-modal-root");
  if (!root || !root.firstElementChild) return;
  root.dataset.requestId = String(Number(root.dataset.requestId || 0) + 1);
  root.innerHTML = "";
  const trigger = state.studentReportTrigger;
  state.studentReportTrigger = null;
  if (trigger?.isConnected) trigger.focus();
}

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeStudentReportModal();
});

function studentReportContent(report) {
  const student = report.student;
  const records = report.records;
  const categories = { present: 0, late: 0, absent: 0, voided: 0, other: 0 };
  const colors = { present: "#61b98a", late: "#e5b64f", absent: "#d77975", voided: "#57a4c7", other: "#aebbb3" };
  const statusOf = (record) => record.voided_at ? "voided" :
    ["present", "late", "absent"].includes(record.status) ? record.status : "other";
  records.forEach((record) => { categories[statusOf(record)] += 1; });
  const activeRecords = categories.present + categories.late + categories.absent + categories.other;
  const gradient = (segments, total) => {
    if (!total) return "conic-gradient(#e8ede9 0% 100%)";
    let position = 0;
    const stops = segments.filter((segment) => segment.value > 0).map((segment) => {
      const start = position;
      position += segment.value / total * 100;
      return `${segment.color} ${start}% ${position}%`;
    });
    return `conic-gradient(${stops.join(", ")})`;
  };
  const markSegments = ["present", "late", "absent", "other"].map((key) => ({
    key, label: key === "other" ? "Other" : key[0].toUpperCase() + key.slice(1), value: categories[key], color: colors[key]
  }));
  const recordSegments = [
    { key: "present", label: "Active", value: activeRecords, color: colors.present },
    { key: "voided", label: "Voided", value: categories.voided, color: colors.voided }
  ];
  const monthly = new Map();
  records.slice().reverse().forEach((record) => {
    const key = record.session_date.slice(0, 7);
    if (!monthly.has(key)) monthly.set(key, { present: 0, late: 0, absent: 0, voided: 0, other: 0 });
    monthly.get(key)[statusOf(record)] += 1;
  });
  const months = [...monthly.entries()].slice(-6);
  const maxMonthCount = Math.max(1, ...months.map(([, counts]) => Object.values(counts).reduce((sum, count) => sum + count, 0)));
  const monthLabel = (key) => {
    const [year, month] = key.split("-").map(Number);
    return `${new Intl.DateTimeFormat("en", { month: "short" }).format(new Date(year, month - 1, 1))} '${String(year).slice(-2)}`;
  };
  const recent = records.slice(0, 5);
  const initials = student.full_name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const standing = records[0];
  return `<div class="student-dashboard">
      <header class="student-profile-identity">
        <div class="student-avatar" aria-hidden="true">${escapeHtml(initials)}</div>
        <div class="student-profile-name">
          <div class="eyebrow">Student profile</div>
          <h3>${escapeHtml(student.full_name)}</h3>
          <p>${escapeHtml(student.username)}</p>
          <div class="student-profile-badges"><span class="badge">${escapeHtml(student.program)}</span>${student.category ? `<span class="badge">${escapeHtml(student.category)}</span>` : ""}<span class="badge">${escapeHtml(student.section_name || "No section")}</span></div>
        </div>
        <div class="student-enrollment"><span>Enrolled</span><strong>${escapeHtml(displayDate(student.created_at.slice(0, 10)))}</strong></div>
      </header>
      <div class="student-profile-grid">
        <aside class="student-profile-left">
          <section class="student-report-card">
            <h3 class="student-card-title">Student details</h3>
            <dl class="student-detail-list">
              <div><dt>Email / username</dt><dd>${escapeHtml(student.username)}</dd></div>
              <div><dt>Program</dt><dd>${escapeHtml(student.program)}</dd></div>
              <div><dt>Category</dt><dd>${escapeHtml(student.category || "None")}</dd></div>
              <div><dt>Section</dt><dd>${escapeHtml(student.section_name || "No section")}</dd></div>
              <div><dt>Semester</dt><dd>${standing ? semesterLabel(standing.semester) : "—"}</dd></div>
              <div><dt>Late marks</dt><dd>${Number(standing?.lates || 0)}</dd></div>
              <div><dt>Absences</dt><dd>${Number(standing?.absences || 0)}</dd></div>
            </dl>
          </section>
          <section class="student-report-card">
            <h3 class="student-card-title">Recent classes</h3>
            ${recent.length ? `<ul class="student-recent-list">${recent.slice(0, 4).map((record) => {
    const status = statusOf(record);
    return `<li><span class="student-status-dot status-${status}"></span><span class="student-recent-date">${escapeHtml(displayDate(record.session_date))}</span><span class="badge ${status === "other" ? "" : status}">${escapeHtml(status)}</span></li>`;
  }).join("")}</ul>` : `<p class="student-empty-note">No attendance sessions recorded.</p>`}
          </section>
        </aside>
        <section class="student-profile-center">
          <div class="student-chart-grid">
            <article class="student-report-card student-chart-card">
              <h3 class="student-card-title">Attendance marks</h3>
              <div class="student-donut" style="--donut-chart:${gradient(markSegments, activeRecords)}"><div><strong>${activeRecords}</strong><span>active</span></div></div>
              <ul class="student-chart-legend">${markSegments.filter((segment) => segment.value > 0).map((segment) => `<li><span style="--legend-color:${segment.color}"></span>${segment.label}<strong>${segment.value}</strong></li>`).join("") || `<li class="student-empty-note">No active attendance marks</li>`}</ul>
            </article>
            <article class="student-report-card student-chart-card">
              <h3 class="student-card-title">Attendance records</h3>
              <div class="student-donut" style="--donut-chart:${gradient(recordSegments, records.length)}"><div><strong>${records.length}</strong><span>records</span></div></div>
              <ul class="student-chart-legend">${recordSegments.map((segment) => `<li><span style="--legend-color:${segment.color}"></span>${segment.label}<strong>${segment.value}</strong></li>`).join("")}</ul>
            </article>
          </div>
          <section class="student-report-card student-monthly-card">
            <h3 class="student-card-title">Attendance activity by month</h3>
            ${months.length ? `<div class="student-month-chart" role="img" aria-label="Monthly attendance records for the last ${months.length} months">${months.map(([key, counts]) => {
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const segments = ["present", "late", "absent", "voided", "other"].filter((status) => counts[status] > 0);
    return `<div class="student-month-column" title="${escapeHtml(monthLabel(key))}: ${total} record${total === 1 ? "" : "s"}"><div class="student-month-stack">${segments.map((status) => `<span class="month-${status}" style="height:${counts[status] / maxMonthCount * 100}%"></span>`).join("")}</div><span class="student-month-label">${escapeHtml(monthLabel(key))}</span></div>`;
  }).join("")}</div><ul class="student-chart-legend student-month-legend">${markSegments.filter((segment) => months.some(([, counts]) => counts[segment.key] > 0)).concat([{ key: "voided", label: "Voided", color: colors.voided }].filter((segment) => months.some(([, counts]) => counts.voided > 0))).map((segment) => `<li><span style="--legend-color:${segment.color}"></span>${segment.label}</li>`).join("")}</ul>` : `<p class="student-empty-note">Monthly attendance activity will appear here.</p>`}
          </section>
        </section>
        <aside class="student-profile-right">
          <section class="student-report-card student-activity-card">
            <h3 class="student-card-title">Recent activity</h3>
            ${recent.length ? `<ol class="student-activity-list">${recent.map((record) => {
    const status = statusOf(record);
    const timeLabel = record.check_in ? `IN ${displayTime(record.check_in)}` : "No check-in time";
    const outLabel = record.check_out ? `OUT ${displayTime(record.check_out)}` : "No check-out";
    return `<li><span class="student-status-dot status-${status}"></span><div><strong>${escapeHtml(displayDate(record.session_date))}</strong><span class="badge ${status === "other" ? "" : status}">${escapeHtml(status)}</span><p>${escapeHtml(timeLabel)} · ${escapeHtml(outLabel)}</p></div></li>`;
  }).join("")}</ol>` : `<p class="student-empty-note">No recent attendance activity.</p>`}
          </section>
        </aside>
      </div>
      <section class="student-report-card student-history-card">
        <h3 class="student-card-title">Attendance history</h3>
        ${records.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Student</th><th>Email / username</th><th>Section</th><th>Semester</th><th>Attendance</th><th>IN</th><th>OUT</th><th>Late marks</th><th>Absences</th></tr></thead><tbody>${records.map((record) => {
    const status = statusOf(record);
    return `<tr><td>${escapeHtml(displayDate(record.session_date))}</td><td><span class="person">${escapeHtml(student.full_name)}</span></td><td>${escapeHtml(student.username)}</td><td>${escapeHtml(student.section_name || "—")}</td><td>${semesterLabel(record.semester)}</td><td><span class="badge ${status === "other" ? "" : status}">${escapeHtml(status)}</span></td><td>${escapeHtml(displayTime(record.check_in))}</td><td>${escapeHtml(displayTime(record.check_out))}</td><td>${Number(record.lates || 0)}</td><td>${Number(record.absences || 0)}</td></tr>`;
  }).join("")}</tbody></table></div>` : `<div class="empty">No attendance records have been recorded for this student.</div>`}
      </section>
    </div>`;
}

// The server owns marks and standing. Only translate the day and scan state for display.
function attendanceLabel(student, day, clock, overview = false) {
  if (student.dropped) return "Dropped";
  if (student.attendance === "time out") return "Missing check-out";
  if (student.attendanceMark) {
    const step = student.check_out ? "Completed" : "Checked in";
    return student.attendanceMark === "late" ? `${step} · late` : step;
  }
  if (student.attendance === "no session") return overview ? "No session today" : "No session";
  if (student.attendance !== "not yet") return student.attendance[0].toUpperCase() + student.attendance.slice(1);
  if (day.noSession || !day.saturday) return overview ? "No session today" : "No session";
  const times = day.schedules?.[student.program] || day.schedule;
  if (day.date > clock.date || clock.clock.slice(0, 5) < times.checkInStart) return "Upcoming";
  if (clock.clock.slice(0, 5) > times.checkOutEnd) return "No check-in";
  return "Awaiting check-in";
}

function renderReviewLinks() {
  const target = document.querySelector("[data-review-links]");
  if (!target || state.reviewCounts?.user !== state.user) return;
  const counts = state.reviewCounts.counts;
  const items = [
    ["letters", counts.letters, "excuse letter"],
    ["transfer", counts.transfer, "transfer request"],
    ["attendance", Number(target.dataset.voids), "void request"],
    ["submissions", counts.submissions, "assignment"]
  ];
  target.replaceChildren();
  for (const [view, count, label] of items) {
    if (!(count > 0)) continue;
    const link = document.createElement("button");
    link.type = "button";
    link.className = "btn btn-secondary btn-small";
    const noun = label + (Number(count) === 1 ? "" : "s") + (view === "submissions" ? " to submit" : " to review");
    link.textContent = `${count} ${noun} →`;
    link.addEventListener("click", () => switchView(view === "submissions" ? "assignments" : view));
    target.append(link);
  }
}

async function renderOverview(main) {
  // A date previously picked in Attendance must never leak into today's overview.
  const calendarRequest = request("/api/session-calendar").catch(() => null);
  const [attendance, assignments, clock] = await Promise.all([
    request("/api/attendance"), request("/api/assignments"), request("/api/today")
  ]);
  if (!main.isConnected) return;
  state.today = clock.date;
  const sessionNote = attendance.noSession?.reason || (!attendance.saturday ? "No regular session today" : "Saturday session");
  const students = attendance.students;
  const student = state.user.role === "student" ? students[0] : null;
  const present = students.filter((student) => student.attendanceMark === "present").length;
  const late = students.filter((student) => student.attendanceMark === "late").length;
  const submitted = assignments.filter((assignment) => assignment.submission).length;
  const role = state.user.role;
  const firstName = state.user.fullName.trim().split(/\s+/)[0] || state.user.fullName;
  const own = role === "student";
  const canScan = availablePortalViews().includes("scanner");
  const summary = own ? [student?.program, state.user.sectionName].filter(Boolean).join(" · ")
    : `${longDate(clock.date)} · ${sessionNote}`;
  const dayLabel = student ? attendanceLabel(student, attendance, clock, true) : "—";
  const times = attendance.schedules?.[student?.program] || attendance.schedule;
  const dayNote = attendance.noSession?.reason || (!attendance.saturday && !student?.attendanceMark
    ? "Regular sessions are on Saturdays" : dayLabel === "Upcoming"
    ? `Check-in opens at ${displayTime(times.checkInStart)}` : displayDate(clock.date));
  const stats = role === "student" ? [
    { label: "My attendance", value: dayLabel, note: dayNote, tone: "session", status: student ? attendanceBadgeClass(student) : "unknown" },
    { label: "Late marks", value: student?.lates || 0, note: "3 late marks count as 1 absence", tone: "warning" },
    { label: "Absences", value: student?.absences || 0, note: student?.dropped ? "Dropped status reached" : "3 absences result in dropped status", tone: "neutral" },
    { label: "Reflections submitted", value: assignments.length ? `${submitted}/${assignments.length}` : "—", note: assignments.length ? "Your assignment progress" : "No assignments yet", tone: "neutral" }
  ] : [
    { label: "Present", value: present, note: displayDate(clock.date), tone: "primary" },
    { label: "Late check-ins", value: late, note: displayDate(clock.date), tone: "warning" },
    { label: "Checked out", value: students.filter((item) => item.attendanceMark && item.check_out).length, note: displayDate(clock.date), tone: "checkout" },
    { label: role === "admin" ? "Assignments posted" : "Assignments", value: assignments.length, note: role === "admin" ? "Available to students" : "Open the module to review", tone: "neutral" }
  ];
  const dashboardHero = heading(own ? `Welcome back, ${firstName}` : "Overview", summary || longDate(clock.date));
  main.innerHTML = `${dashboardHero}
    <section class="session-strip" aria-label="Session information">
      <div class="session-info">${icons.schedule}<div><strong>${escapeHtml(own ? longDate(clock.date) : (role === "admin" ? "All sections" : state.user.sectionName || "No section assigned"))}</strong>
        <span data-next-session>${escapeHtml(own ? sessionNote : "Attendance and session records")}</span></div></div>
      ${!own || canScan ? `<div class="session-actions">
        ${own ? "" : `<button type="button" class="btn btn-secondary" data-dashboard-view="attendance">${icons.attendance}View roster</button>`}
        ${canScan ? `<button type="button" class="btn btn-primary" data-dashboard-view="scanner">${icons.scanner}Open scanner</button>` : ""}
      </div>` : ""}
    </section>
    <div class="stats" aria-label="Dashboard summary">${stats.map((stat) => `<article class="stat-card stat-card-${stat.tone}"${stat.status ? ` data-status="${escapeHtml(stat.status)}"` : ""}><div class="stat-label">${escapeHtml(stat.label)}</div><div class="stat-value">${escapeHtml(stat.value)}</div><div class="stat-note">${escapeHtml(stat.note)}</div></article>`).join("")}</div>
    <nav class="review-links" data-review-links data-voids="${attendance.voidRequests?.length || 0}" aria-label="Pending work"></nav>
    ${role === "student" ? "" : `<section class="panel analytics-panel" id="analytics-panel">
      <div class="panel-head analytics-head"><div><h2>Analytics</h2><p data-analytics-caption>Loading…</p></div>
        <div class="analytics-actions"><select class="pill-select" id="analytics-semester" data-analytics-semester aria-label="Semester"><option value="1">1st semester</option><option value="2">2nd semester</option></select>
        <button class="btn btn-secondary btn-small" type="button" data-export-dates>Export by date</button>
        <button class="btn btn-primary btn-small" type="button" data-export-report>${icons.download}<span>Export overall report</span></button></div></div>
      <div data-analytics-body></div>
    </section>`}
    ${own ? `<section class="panel day-record"><h2>Today’s attendance</h2>
      <div>${icons.attendance}<span>Check-in <strong>${escapeHtml(displayTime(student?.check_in))}</strong></span>
      <span>Check-out <strong>${escapeHtml(displayTime(student?.check_out))}</strong></span></div>
      <button class="btn btn-secondary btn-small" data-dashboard-view="attendance">View history</button></section>` :
      `<details class="panel day-details"><summary>Attendance snapshot · ${escapeHtml(displayDate(clock.date))}</summary>
      ${attendanceTable(students, false, false, false, attendance, clock)}</details>`}
    <section class="panel"><div class="panel-head"><div><h2>Assignments</h2><p>${own ? "Review your work and upcoming deadlines." : "View recent assignments and check submissions."}</p></div><button class="btn btn-secondary btn-small" id="open-submissions">Open assignments</button></div>
      ${assignments.length ? `<div class="assignment-list">${assignments.slice(0, 2).map((item) => `<article class="assignment-card"><div class="assignment-top"><div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.instructions)}</p></div><span class="badge ${item.submission ? "submitted" : "not-yet"}">${item.submission ? "Submitted" : "Open"}</span></div><div class="assignment-meta">${item.due_date ? `Due ${escapeHtml(displayDate(item.due_date))}` : "No due date"}</div></article>`).join("")}</div>` : `<div class="empty">Assignments and activities posted for your section will appear here.</div>`}
    </section>`;
  document.getElementById("open-submissions").addEventListener("click", () => switchView("assignments"));
  const nextSession = main.querySelector("[data-next-session]");
  calendarRequest.then((calendar) => {
    if (!nextSession.isConnected) return;
    const next = calendar?.saturdays?.find((day) => day.session && day.date > clock.date);
    if (next) nextSession.textContent = `Next session · ${longDate(next.date)}`;
  });
  renderReviewLinks();
  main.insertAdjacentHTML("beforeend", `<section class="panel facilitator-panel" id="facilitator-panel" aria-busy="true"><div class="loading"></div></section>`);
  loadFacilitatorPanel(main.querySelector("#facilitator-panel"));
  const analyticsPanel = main.querySelector("#analytics-panel");
  if (analyticsPanel) {
    const analyticsTerm = () => [analyticsPanel.querySelector("[data-analytics-semester]").value, viewedSchoolYear()];
    analyticsPanel.querySelector("[data-analytics-semester]").addEventListener("change", () => loadAnalytics(main, ...analyticsTerm()));
    analyticsPanel.querySelector("[data-export-dates]").addEventListener("click", openAttendanceExport);
    analyticsPanel.querySelector("[data-export-report]").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const label = button.innerHTML;
      button.style.width = `${button.getBoundingClientRect().width}px`;
      button.disabled = true;
      button.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span>Preparing…`;
      try {
        const result = await exportOverallReport(...analyticsTerm());
        showToast(`Overall report ready: ${result.students} student${result.students === 1 ? "" : "s"}, ${result.records} attendance record${result.records === 1 ? "" : "s"}.`);
      } catch (error) {
        showToast(errorText(error), "bad");
      } finally {
        button.innerHTML = label;
        button.style.width = "";
        button.disabled = false;
      }
    });
    loadAnalytics(main, "", viewedSchoolYear());
  }
  main.querySelectorAll("[data-dashboard-view]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.dashboardView === "attendance") state.sessionDate = saturdayOnOrBefore(clock.date);
      switchView(button.dataset.dashboardView);
    });
  });
  bindStudentReportLinks(main);
}

// ---------- Facilitator profiles ----------

function facilitatorInitials(name) {
  const parts = String(name || "?").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function facilitatorAvatar(person, size = "") {
  return person.photoUrl
    ? `<img class="facilitator-photo ${size}" src="${escapeHtml(person.photoUrl)}" alt="Photo of ${escapeHtml(person.name)}" loading="lazy">`
    : `<div class="facilitator-photo facilitator-initials ${size}" aria-hidden="true">${escapeHtml(facilitatorInitials(person.name))}</div>`;
}

function facilitatorCard(person, { showSection = false } = {}) {
  const details = [
    ["Contact", person.contact],
    ["Consultation hours", person.availability]
  ].filter(([, value]) => value);
  const empty = !person.bio && !details.length && !person.photoUrl;
  return `<article class="facilitator-card${person.isMe ? " is-me" : ""}">
    ${facilitatorAvatar(person)}
    <div class="facilitator-info">
      <div class="facilitator-name-row"><h3>${escapeHtml(person.name)}</h3>${person.isMe ? `<span class="badge">You</span>` : ""}</div>
      <div class="facilitator-role">${staffLabel(person.facilitatorSlot)}${showSection || person.isMe ? ` · ${escapeHtml(person.sectionName || "No section")}` : ""}</div>
      ${person.email.includes("@") ? `<a class="facilitator-email" href="mailto:${escapeHtml(person.email)}">${escapeHtml(person.email)}</a>` : `<span class="facilitator-email">${escapeHtml(person.email)}</span>`}
      ${person.bio ? `<p class="facilitator-bio">${escapeHtml(person.bio)}</p>` : ""}
      ${details.length ? `<dl class="facilitator-details">${details.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>` : ""}
      ${empty && person.isMe ? `<p class="subtle facilitator-hint">Add a photo and a short message so your students can recognize you.</p>` : ""}
      ${person.isMe ? `<button class="btn btn-primary btn-small" type="button" data-edit-facilitator-profile>Edit my profile</button>` : ""}
    </div>
  </article>`;
}

async function loadFacilitatorPanel(panel) {
  if (!panel) return;
  const role = state.user.role;
  let data;
  try {
    data = await request("/api/facilitator-profiles");
  } catch (error) {
    panel.innerHTML = `<div class="form-error">${escapeHtml(errorText(error))}</div>`;
    return;
  }
  if (!panel.isConnected) return;
  const people = data.facilitators;
  const title = role === "student" ? (people.length === 1 ? "Your facilitator" : "Your facilitators")
    : role === "facilitator" ? (people.length > 1 ? "Facilitator profiles" : "My facilitator profile") : "Facilitators";
  const caption = role === "student"
    ? (people.length ? `The facilitator${people.length === 1 ? "" : "s"} assigned to ${escapeHtml(data.sectionName || "your section")}.` : "")
    : role === "facilitator" ? `Students in ${escapeHtml(state.user.sectionName || "your section")} see this profile on their Overview.`
      : `${people.length} facilitator${people.length === 1 ? "" : "s"}. Students see the profile of the facilitators in their section.`;
  const ordered = [...people].sort((a, b) => Number(b.isMe) - Number(a.isMe));
  const emptyText = role === "student"
    ? (state.user.sectionId ? "No facilitator is assigned to your section yet." : "You are not assigned to a section yet.")
    : role === "facilitator" ? "Ask an admin to assign you to a section first." : "No facilitator accounts yet.";
  panel.removeAttribute("aria-busy");
  panel.innerHTML = `<div class="panel-head"><div><h2>${title}</h2>${caption ? `<p>${caption}</p>` : ""}</div></div>
    ${ordered.length ? `<div class="facilitator-grid${ordered.length === 1 ? " is-single" : ""}">${ordered.map((person) => facilitatorCard(person, { showSection: role === "admin" })).join("")}</div>` : `<div class="empty">${emptyText}</div>`}`;
  panel.querySelector("[data-edit-facilitator-profile]")?.addEventListener("click", () => {
    openFacilitatorProfileEditor(ordered.find((person) => person.isMe), () => loadFacilitatorPanel(panel));
  });
}

function openFacilitatorProfileEditor(me, onSaved) {
  openFormModal({
    title: "Edit my profile",
    description: "Students in your section see this on their Overview. Your name and email come from your account.",
    fields: `<div class="facilitator-editor">
      <div class="facilitator-photo-field">
        <div data-photo-preview>${facilitatorAvatar(me, "is-large")}</div>
        <div class="facilitator-photo-actions">
          <label class="btn btn-secondary btn-small facilitator-photo-pick">${me.photoUrl ? "Change photo" : "Add photo"}<input name="photo" type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" hidden></label>
          ${me.photoUrl ? `<label class="facilitator-remove-photo"><input type="checkbox" name="removePhoto" value="1"> Remove photo</label>` : ""}
          <span class="field-hint">JPG or PNG, up to 3 MB. A clear photo of your face helps students recognize you.</span>
        </div>
      </div>
      <label class="field">Message to students (optional)<textarea name="bio" rows="3" maxlength="500" placeholder="For example: Hi! I'm your NSTP facilitator for this section.">${escapeHtml(me.bio)}</textarea></label>
      <label class="field">Contact (optional)<input name="contact" maxlength="150" placeholder="For example: Messenger: Juan Dela Cruz · 0917 123 4567" value="${escapeHtml(me.contact)}"></label>
      <label class="field">Consultation hours (optional)<input name="availability" maxlength="150" placeholder="For example: Saturdays after the session, Room 204" value="${escapeHtml(me.availability)}"></label>
    </div>`,
    submitLabel: "Save profile",
    onOpen(form) {
      form.classList.add("facilitator-profile-modal");
      const input = form.querySelector("[name=photo]");
      const preview = form.querySelector("[data-photo-preview]");
      const remove = form.querySelector("[name=removePhoto]");
      input.addEventListener("change", () => {
        const file = input.files[0];
        if (!file) return;
        if (remove) remove.checked = false;
        form.querySelector(".facilitator-photo-pick").firstChild.textContent = "Change photo";
        const url = URL.createObjectURL(file);
        preview.innerHTML = `<img class="facilitator-photo is-large" src="${url}" alt="New photo preview">`;
      });
      remove?.addEventListener("change", () => {
        if (remove.checked) {
          input.value = "";
          preview.innerHTML = facilitatorAvatar({ ...me, photoUrl: "" }, "is-large");
        } else preview.innerHTML = facilitatorAvatar(me, "is-large");
      });
    },
    async onSubmit(values, form) {
      const file = form.querySelector("[name=photo]").files[0];
      if (file && file.size > 3 * 1024 * 1024) throw new Error("The profile photo must be 3 MB or smaller.");
      const body = new FormData(form);
      if (!file) body.delete("photo");
      await request("/api/facilitator-profile", { method: "PUT", body });
      showToast("Profile saved. Students in your section can see it.");
      onSaved?.();
    }
  });
}

// ---------- Overview analytics (facilitators and admins) ----------

const svgNamespace = "http://www.w3.org/2000/svg";

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(svgNamespace, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function shortDate(date) {
  return new Intl.DateTimeFormat("en", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${date}T12:00:00Z`));
}

function percentText(value) {
  return value === null || value === undefined ? "—" : `${Number(value).toFixed(value % 1 ? 1 : 0)}%`;
}

// Axis top and a whole-number step (student counts), at most five gridlines above zero.
function niceScale(value) {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, value)));
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10].map((factor) => Math.max(1, factor * magnitude)).find((candidate) => Math.ceil(value / candidate) <= 5);
  return { max: Math.max(1, Math.ceil(value / step)) * step, step };
}

// One tooltip per chart; values lead, labels follow. Text goes in with textContent.
function chartTooltip(container) {
  const tip = document.createElement("div");
  tip.className = "chart-tooltip";
  tip.setAttribute("role", "status");
  tip.hidden = true;
  container.appendChild(tip);
  return {
    show(target, title, rows, event) {
      tip.replaceChildren();
      const heading = document.createElement("div");
      heading.className = "chart-tooltip-title";
      heading.textContent = title;
      tip.appendChild(heading);
      for (const row of rows) {
        const line = document.createElement("div");
        line.className = "chart-tooltip-row";
        if (row.color) {
          const key = document.createElement("span");
          key.className = "chart-tooltip-key";
          key.style.background = row.color;
          line.appendChild(key);
        }
        const value = document.createElement("strong");
        value.textContent = row.value;
        const label = document.createElement("span");
        label.textContent = row.label;
        line.append(value, label);
        tip.appendChild(line);
      }
      tip.hidden = false;
      const box = container.getBoundingClientRect();
      const mark = target.getBoundingClientRect();
      const x = event?.clientX ?? mark.left + mark.width / 2;
      const y = event?.clientY ?? mark.top;
      const left = Math.min(Math.max(8, x - box.left + 14), box.width - tip.offsetWidth - 8);
      const top = Math.max(8, y - box.top - tip.offsetHeight - 12);
      tip.style.transform = `translate(${left}px, ${top}px)`;
    },
    hide() { tip.hidden = true; }
  };
}

function chartColor(name) {
  return getComputedStyle(document.querySelector(".analytics-panel") || document.documentElement).getPropertyValue(name).trim();
}

// Horizontal bars: attendance rate for each section, value at the tip.
function drawSectionChart(container, sections) {
  container.replaceChildren();
  const rows = sections.filter((section) => section.rate !== null);
  if (!rows.length) {
    container.innerHTML = `<div class="empty chart-empty" style="height:${Math.max(1, sections.length) * 30 + 28}px">Rates appear after the first Saturday session.</div>`;
    return;
  }
  const width = Math.max(280, container.clientWidth);
  const labelWidth = Math.min(150, Math.max(80, width * 0.32));
  const rowHeight = 30;
  const margin = { top: 6, right: 48, bottom: 22, left: labelWidth };
  const height = margin.top + rows.length * rowHeight + margin.bottom;
  const plotWidth = width - margin.left - margin.right;
  const x = (value) => margin.left + (value / 100) * plotWidth;
  const svg = svgElement("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Attendance rate by section" });
  [0, 25, 50, 75, 100].forEach((value) => {
    svg.appendChild(svgElement("line", { x1: x(value), x2: x(value), y1: margin.top, y2: height - margin.bottom, class: value ? "chart-grid" : "chart-baseline" }));
    const label = svgElement("text", { x: x(value), y: height - 6, class: "chart-axis", "text-anchor": "middle" });
    label.textContent = `${value}%`;
    svg.appendChild(label);
  });
  const color = chartColor("--viz-bar");
  const tooltip = chartTooltip(container);
  rows.forEach((section, index) => {
    const center = margin.top + index * rowHeight + rowHeight / 2;
    const group = svgElement("g", { class: "chart-column", tabindex: "0", "aria-label": `${section.name}: ${percentText(section.rate)} attendance` });
    group.appendChild(svgElement("rect", { x: 0, y: center - rowHeight / 2, width, height: rowHeight, class: "chart-hit" }));
    const name = svgElement("text", { x: margin.left - 10, y: center + 4, class: "chart-label", "text-anchor": "end" });
    name.textContent = section.name.length > 22 ? `${section.name.slice(0, 21)}…` : section.name;
    group.appendChild(name);
    const barHeight = 16;
    const end = x(section.rate);
    const length = Math.max(2, end - margin.left);
    const r = Math.min(4, length / 2);
    group.appendChild(svgElement("path", { d: `M${margin.left},${center - barHeight / 2} H${margin.left + length - r} Q${margin.left + length},${center - barHeight / 2} ${margin.left + length},${center - barHeight / 2 + r} V${center + barHeight / 2 - r} Q${margin.left + length},${center + barHeight / 2} ${margin.left + length - r},${center + barHeight / 2} H${margin.left} Z`, fill: color }));
    const value = svgElement("text", { x: margin.left + length + 6, y: center + 4, class: "chart-value" });
    value.textContent = percentText(section.rate);
    group.appendChild(value);
    const show = (event) => tooltip.show(group, section.name, [
      { color, value: percentText(section.rate), label: "attendance rate" },
      { value: section.students, label: `students (${sectionPrograms(section).map((n, i) => `${n} ${programList[i]}`).join(", ")})` },
      { value: `${section.present} / ${section.late} / ${section.absent}`, label: "present / late / absent" }
    ], event);
    group.addEventListener("pointermove", show);
    group.addEventListener("focus", () => show());
    group.addEventListener("pointerleave", () => tooltip.hide());
    group.addEventListener("blur", () => tooltip.hide());
    svg.appendChild(group);
  });
  container.prepend(svg);
}

// Smooth line through the points that never overshoots them (monotone cubic).
function monotonePath(points) {
  const n = points.length;
  if (n === 1) return `M${points[0].x},${points[0].y}`;
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((points[i + 1].y - points[i].y) / (points[i + 1].x - points[i].x));
  const m = points.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  let path = `M${points[0].x},${points[0].y}`;
  for (let i = 0; i < n - 1; i++) {
    const h = (points[i + 1].x - points[i].x) / 3;
    path += ` C${points[i].x + h},${points[i].y + m[i] * h} ${points[i + 1].x - h},${points[i + 1].y - m[i + 1] * h} ${points[i + 1].x},${points[i + 1].y}`;
  }
  return path;
}

const sessionSeries = [
  { key: "present", label: "Present", color: "--viz-present" },
  { key: "late", label: "Late", color: "--viz-late" },
  { key: "absent", label: "Absent", color: "--viz-absent" }
];

// Lines: present, late, and absent students for each Saturday, with a hover band and tooltip.
function drawSessionChart(container, sessions) {
  container.replaceChildren();
  if (!sessions.length) {
    container.innerHTML = `<div class="empty chart-empty" style="height:260px">No Saturday sessions in this semester yet.</div>`;
    return;
  }
  const width = Math.max(300, container.clientWidth);
  const height = 260;
  const margin = { top: 16, right: 16, bottom: 30, left: 36 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const scale = niceScale(Math.max(1, ...sessions.flatMap((session) => [session.present, session.late, session.absent || 0])));
  const step = sessions.length > 1 ? plotWidth / (sessions.length - 1) : 0;
  const xAt = (index) => (sessions.length > 1 ? margin.left + step * index : margin.left + plotWidth / 2);
  const y = (value) => margin.top + plotHeight - (value / scale.max) * plotHeight;
  const svg = svgElement("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Attendance by Saturday: present, late, and absent students" });
  for (let value = 0; value <= scale.max; value += scale.step) {
    svg.appendChild(svgElement("line", { x1: margin.left, x2: width - margin.right, y1: y(value), y2: y(value), class: value ? "chart-grid" : "chart-baseline" }));
    const label = svgElement("text", { x: margin.left - 10, y: y(value) + 3, class: "chart-axis", "text-anchor": "end" });
    label.textContent = value.toLocaleString("en-US");
    svg.appendChild(label);
  }
  const labelEvery = Math.max(1, Math.ceil(sessions.length / Math.max(1, Math.floor(plotWidth / 60))));
  sessions.forEach((session, index) => {
    if (index % labelEvery) return;
    const label = svgElement("text", { x: xAt(index), y: height - 8, class: "chart-axis", "text-anchor": "middle" });
    label.textContent = shortDate(session.date);
    svg.appendChild(label);
  });

  const band = svgElement("rect", { class: "chart-crosshair", y: margin.top - 6, width: 22, height: plotHeight + 6, rx: 11, visibility: "hidden" });
  svg.appendChild(band);
  const colors = Object.fromEntries(sessionSeries.map((series) => [series.key, chartColor(series.color)]));
  const valueOf = (session, key) => (key === "absent" && session.inProgress ? null : session[key]);
  for (const series of sessionSeries) {
    // A missing value (absent while today's session is still open) breaks the line.
    let run = [];
    const flush = () => {
      if (run.length > 1) svg.appendChild(svgElement("path", { d: monotonePath(run), class: "chart-line", stroke: colors[series.key] }));
      else if (run.length === 1) svg.appendChild(svgElement("circle", { cx: run[0].x, cy: run[0].y, r: 3, fill: colors[series.key] }));
      run = [];
    };
    sessions.forEach((session, index) => {
      const value = valueOf(session, series.key);
      if (value === null || value === undefined) flush();
      else run.push({ x: xAt(index), y: y(value) });
    });
    flush();
  }
  const markers = Object.fromEntries(sessionSeries.map((series) => {
    const marker = svgElement("circle", { r: 4.5, class: "chart-marker", fill: colors[series.key], visibility: "hidden" });
    svg.appendChild(marker);
    return [series.key, marker];
  }));

  const overlay = svgElement("rect", {
    x: margin.left - Math.max(step / 2, 12), y: margin.top, width: plotWidth + Math.max(step, 24), height: plotHeight,
    class: "chart-overlay", tabindex: "0", role: "slider", "aria-label": "Saturday", "aria-valuemin": "1", "aria-valuemax": String(sessions.length)
  });
  svg.appendChild(overlay);
  container.prepend(svg);
  const tooltip = chartTooltip(container);
  let active = -1;
  const showAt = (index) => {
    active = index;
    const session = sessions[index];
    const x = xAt(index);
    band.setAttribute("x", x - 11);
    band.setAttribute("visibility", "visible");
    let top = margin.top + plotHeight;
    for (const series of sessionSeries) {
      const value = valueOf(session, series.key);
      const marker = markers[series.key];
      if (value === null || value === undefined) { marker.setAttribute("visibility", "hidden"); continue; }
      marker.setAttribute("cx", x);
      marker.setAttribute("cy", y(value));
      marker.setAttribute("visibility", "visible");
      top = Math.min(top, y(value));
    }
    const attended = session.present + session.late;
    const rate = session.enrolled && !session.inProgress ? Math.round((attended / session.enrolled) * 1000) / 10 : null;
    overlay.setAttribute("aria-valuenow", String(index + 1));
    overlay.setAttribute("aria-valuetext", `${displayDate(session.date)}: ${session.present} present, ${session.late} late, ${session.inProgress ? "session in progress" : `${session.absent} absent`}`);
    const box = svg.getBoundingClientRect();
    const ratio = box.width / width || 1;
    tooltip.show(band, `${displayDate(session.date)}${session.inProgress ? " · in progress" : ""}`, [
      { color: colors.present, value: session.present, label: "present" },
      { color: colors.late, value: session.late, label: "late" },
      { color: colors.absent, value: session.inProgress ? "—" : session.absent, label: session.inProgress ? "absent (not final yet)" : "absent" },
      { value: percentText(rate), label: `attendance of ${session.enrolled} enrolled` }
    ], { clientX: box.left + x * ratio, clientY: box.top + top * ratio });
  };
  const hide = () => {
    band.setAttribute("visibility", "hidden");
    Object.values(markers).forEach((marker) => marker.setAttribute("visibility", "hidden"));
    tooltip.hide();
  };
  overlay.addEventListener("pointermove", (event) => {
    const box = svg.getBoundingClientRect();
    const localX = (event.clientX - box.left) * (width / box.width);
    const index = step ? Math.round((localX - margin.left) / step) : 0;
    const clamped = Math.min(sessions.length - 1, Math.max(0, index));
    if (clamped !== active || band.getAttribute("visibility") === "hidden") showAt(clamped);
  });
  overlay.addEventListener("pointerleave", () => { if (document.activeElement !== overlay) hide(); });
  overlay.addEventListener("focus", () => showAt(active >= 0 ? active : sessions.length - 1));
  overlay.addEventListener("blur", hide);
  overlay.addEventListener("keydown", (event) => {
    const moves = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };
    let next = null;
    if (event.key in moves) next = Math.min(sessions.length - 1, Math.max(0, (active >= 0 ? active : 0) + moves[event.key]));
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = sessions.length - 1;
    if (next === null) return;
    event.preventDefault();
    showAt(next);
  });
}

const standingParts = [
  { key: "good", label: "Good standing", total: "good", color: "--viz-present" },
  { key: "at risk", label: "At risk", total: "atRisk", color: "--viz-late" },
  { key: "dropped", label: "Dropped", total: "dropped", color: "--viz-absent" }
];

function donutArc(center, outer, inner, start, end) {
  const point = (radius, angle) => `${center + radius * Math.cos(angle)},${center + radius * Math.sin(angle)}`;
  const large = end - start > Math.PI ? 1 : 0;
  return `M${point(outer, start)} A${outer},${outer} 0 ${large} 1 ${point(outer, end)} L${point(inner, end)} A${inner},${inner} 0 ${large} 0 ${point(inner, start)} Z`;
}

// Donut: how many students are in good standing, at risk, or dropped; the total sits in the middle.
function drawStandingDonut(container, totals) {
  container.replaceChildren();
  const size = Math.max(160, Math.min(210, container.clientWidth));
  const center = size / 2;
  const outer = center - 2;
  const inner = outer * 0.62;
  const total = standingParts.reduce((sum, part) => sum + totals[part.total], 0);
  const svg = svgElement("svg", {
    width: size, height: size, viewBox: `0 0 ${size} ${size}`, role: "img",
    "aria-label": `Standing: ${standingParts.map((part) => `${totals[part.total]} ${part.label.toLowerCase()}`).join(", ")}`
  });
  const tooltip = chartTooltip(container);
  const parts = standingParts.filter((part) => totals[part.total] > 0);
  if (!parts.length) {
    svg.appendChild(svgElement("circle", { cx: center, cy: center, r: (outer + inner) / 2, "stroke-width": outer - inner, class: "chart-ring-empty" }));
  }
  let angle = -Math.PI / 2;
  for (const part of parts) {
    const value = totals[part.total];
    const sweep = (value / total) * Math.PI * 2;
    const color = chartColor(part.color);
    const slice = parts.length === 1
      ? svgElement("circle", { cx: center, cy: center, r: (outer + inner) / 2, fill: "none", class: "chart-slice", style: `stroke:${color};stroke-width:${outer - inner}px` })
      : svgElement("path", { d: donutArc(center, outer, inner, angle, angle + sweep), fill: color, class: "chart-slice" });
    slice.setAttribute("tabindex", "0");
    slice.setAttribute("aria-label", `${part.label}: ${value} of ${total}`);
    const show = (event) => tooltip.show(slice, part.label, [
      { color, value, label: `student${value === 1 ? "" : "s"}` },
      { value: percentText(Math.round((value / total) * 1000) / 10), label: "of all students" }
    ], event);
    slice.addEventListener("pointermove", show);
    slice.addEventListener("focus", () => show());
    slice.addEventListener("pointerleave", () => tooltip.hide());
    slice.addEventListener("blur", () => tooltip.hide());
    svg.appendChild(slice);
    angle += sweep;
  }
  const number = svgElement("text", { x: center, y: center + 4, class: "chart-donut-total", "text-anchor": "middle" });
  number.textContent = total.toLocaleString("en-US");
  const caption = svgElement("text", { x: center, y: center + 22, class: "chart-donut-caption", "text-anchor": "middle" });
  caption.textContent = total === 1 ? "student" : "students";
  svg.append(number, caption);
  container.prepend(svg);
}

const analyticsIcons = {
  users: `<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>`,
  check: `<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="M22 4 12 14.01l-3-3"/>`,
  alert: `<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>`,
  file: `<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/>`,
  up: `<path d="M7 17 17 7"/><path d="M7 7h10v10"/>`,
  down: `<path d="m7 7 10 10"/><path d="M17 7v10H7"/>`
};

function analyticsIcon(name) {
  return svgIcon(analyticsIcons[name]);
}

// Summary strip: four figures, each with an icon and a line of context underneath.
function analyticsTiles(data) {
  const { totals, sessions } = data;
  const held = sessions.filter((session) => !session.inProgress && session.enrolled);
  const rateOf = (session) => ((session.present + session.late) / session.enrolled) * 100;
  const last = held.at(-1);
  const previous = held.at(-2);
  const change = last && previous ? Math.round((rateOf(last) - rateOf(previous)) * 10) / 10 : null;
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const rateFoot = change === null
    ? `${plural(totals.sessions, "Saturday")} held so far`
    : change === 0
      ? `No change from ${shortDate(previous.date)} to ${shortDate(last.date)}`
      : `<span class="kpi-trend trend-${change > 0 ? "up" : "down"}">${analyticsIcon(change > 0 ? "up" : "down")}<span class="sr-only">${change > 0 ? "Up" : "Down"}</span></span><strong>${change > 0 ? "+" : ""}${change} pts</strong> from ${shortDate(previous.date)} to ${shortDate(last.date)}`;
  const tiles = [
    { label: "Total students", value: totals.students.toLocaleString("en-US"), icon: "users", tone: "blue", foot: programList.map((code) => `<strong>${data.programs.find((item) => item.name === code)?.students || 0}</strong> ${code}`).join(" · ") },
    { label: "Attendance rate", value: percentText(totals.rate), icon: "check", tone: "green", foot: rateFoot },
    { label: "Need follow-up", value: (totals.atRisk + totals.dropped).toLocaleString("en-US"), icon: "alert", tone: "amber", foot: `<strong>${totals.atRisk}</strong> at risk · <strong>${totals.dropped}</strong> dropped` },
    { label: "Submission rate", value: percentText(totals.submissionRate), icon: "file", tone: "plum", foot: `${plural(totals.assignments, "assignment")} posted` }
  ];
  return `<div class="kpi-strip">${tiles.map((tile) => `<div class="kpi kpi-${tile.tone}">
      <div class="kpi-value">${escapeHtml(tile.value)}</div><div class="kpi-label">${tile.tone === "amber" ? `<button type="button" data-follow-up>Need follow-up →</button>` : escapeHtml(tile.label)}</div>
      <span class="kpi-icon">${analyticsIcon(tile.icon)}</span><div class="kpi-foot">${tile.foot}</div></div>`).join("")}</div>`;
}

// Student list: everyone in scope with their standing, most absences first, ten at a time.
function studentListTable(students, filter, showAll) {
  const order = { dropped: 0, "at risk": 1, good: 2 };
  const rows = students
    .filter((student) => filter === "all" || (filter === "follow-up" ? student.standing !== "good" : student.standing === filter))
    .sort((a, b) => b.absences - a.absences || order[a.standing] - order[b.standing] || sheetStudentName(a).localeCompare(sheetStudentName(b)));
  if (!rows.length) {
    return `<div class="empty">${filter === "all" ? "No students yet." : filter === "good" ? "No students in good standing." : "No students need follow-up."}</div>`;
  }
  const shown = showAll ? rows : rows.slice(0, 10);
  const part = (standing) => standingParts.find((item) => item.key === standing);
  return `<div class="table-wrap"><table class="student-list-table"><thead><tr><th>No</th><th>Student</th><th>Section</th><th>Program</th><th>Present</th><th>Late</th><th>Absences</th><th>Rate</th><th>Standing</th><th><span class="sr-only">Report</span></th></tr></thead><tbody>${shown.map((student, index) => `<tr>
      <td>${index + 1}</td>
      <td><strong>${escapeHtml(sheetStudentName(student))}</strong><small>${escapeHtml(student.username || "")}</small></td>
      <td>${escapeHtml(student.section_name || "—")}</td><td>${escapeHtml(programLabel(student))}</td>
      <td>${student.present}</td><td>${student.late}</td><td>${student.absences}</td><td>${percentText(student.rate)}</td>
      <td><span class="standing-pill"><span class="standing-dot" style="background:var(${part(student.standing).color})" aria-hidden="true"></span>${part(student.standing).label}</span></td>
      <td><button type="button" class="btn btn-secondary btn-small" data-student-report="${Number(student.id)}" aria-label="View report for ${escapeHtml(sheetStudentName(student))}">View</button></td></tr>`).join("")}</tbody></table></div>
    ${rows.length > 10 ? `<div class="student-list-more"><button type="button" class="btn btn-secondary btn-small" data-student-more>${showAll ? "Show fewer" : `Show all ${rows.length} students`}</button></div>` : ""}`;
}

function termQuery(semester, schoolYear) {
  const query = new URLSearchParams();
  if (semester) query.set("semester", semester);
  if (schoolYear) query.set("schoolYear", schoolYear);
  return query.toString();
}

async function loadAnalytics(main, semester = "", schoolYear = "") {
  const panel = main.querySelector("#analytics-panel");
  if (!panel) return;
  const body = panel.querySelector("[data-analytics-body]");
  const refreshing = Boolean(body.querySelector(".kpi-strip"));
  if (refreshing) {
    body.classList.add("is-refreshing");
  } else {
    body.innerHTML = `<div class="analytics-loading"><div class="skeleton-block" style="height:112px"></div><div class="analytics-loading-row"><div class="skeleton-block" style="height:394px"></div><div class="skeleton-block" style="height:394px"></div></div><div class="skeleton-block" style="height:420px"></div></div>`;
  }
  body.setAttribute("aria-busy", "true");
  const token = (panel.loadToken || 0) + 1;
  panel.loadToken = token;
  let data;
  try {
    const query = termQuery(semester, schoolYear);
    data = await request(`/api/analytics${query ? `?${query}` : ""}`);
  } catch (error) {
    if (panel.loadToken !== token) return;
    body.classList.remove("is-refreshing");
    body.removeAttribute("aria-busy");
    if (refreshing) showToast(errorText(error), "bad");
    else body.innerHTML = `<div class="form-error">${escapeHtml(errorText(error))}</div>`;
    return;
  }
  // Only the latest request is drawn, so switching semesters quickly never shows older numbers.
  if (!panel.isConnected || panel.loadToken !== token) return;
  // Keep the reader's place: which "Show as table" boxes were open, and the student list filter.
  const openTables = [...body.querySelectorAll("details.chart-table")].map((details) => details.open);
  panel.studentFilter ??= "all";
  panel.querySelector("[data-analytics-semester]").value = String(data.semester);
  panel.querySelector("[data-analytics-caption]").textContent =
    `${data.schoolYear ? `${schoolYearText(data.schoolYear)} · ` : ""}${data.semester === 1 ? "1st" : "2nd"} semester · ${data.scope} · ${displayDate(data.startDate)} to ${displayDate(data.endDate)}${data.asOf < data.startDate ? " · starts " + displayDate(data.startDate) : `, data through ${displayDate(data.asOf)}`}`;
  const legend = sessionSeries
    .map((series) => `<span class="chart-legend-item"><span class="chart-legend-swatch" style="background:var(${series.color})"></span>${series.label}</span>`).join("");
  const studentTotal = data.totals.students;
  body.innerHTML = `${analyticsTiles(data)}
    <div class="analytics-grid">
      <figure class="chart-card chart-card-main">
        <div class="chart-card-head"><figcaption><strong>Attendance analytics</strong><span>Students present, late, and absent each Saturday</span></figcaption><div class="chart-legend">${legend}</div></div>
        <div class="chart-area" data-chart-sessions></div>
        <details class="chart-table"><summary>Show as table</summary><div class="table-wrap"><table><thead><tr><th>Saturday</th><th>Enrolled</th><th>Present</th><th>Late</th><th>Absent</th><th>Rate</th></tr></thead><tbody>${data.sessions.map((session) => `<tr><td>${escapeHtml(displayDate(session.date))}${session.inProgress ? " (in progress)" : ""}</td><td>${session.enrolled}</td><td>${session.present}</td><td>${session.late}</td><td>${session.inProgress ? "—" : session.absent}</td><td>${session.inProgress || !session.enrolled ? "—" : percentText(Math.round(((session.present + session.late) / session.enrolled) * 1000) / 10)}</td></tr>`).join("")}</tbody></table></div></details>
      </figure>
      <figure class="chart-card chart-card-side">
        <div class="chart-card-head"><figcaption><strong>Standing</strong><span>3 late marks count as 1 absence</span></figcaption></div>
        <div class="chart-area chart-donut" data-chart-standing></div>
        <ul class="donut-legend">${standingParts.map((part) => {
          const value = data.totals[part.total];
          return `<li><span class="legend-dot" style="background:var(${part.color})" aria-hidden="true"></span>${part.label}<strong>${value}</strong><em>${studentTotal ? percentText(Math.round((value / studentTotal) * 1000) / 10) : "—"}</em></li>`;
        }).join("")}</ul>
      </figure>
      <section class="chart-card chart-card-wide" aria-labelledby="student-list-title">
        <div class="chart-card-head"><div class="chart-title"><strong id="student-list-title">Student list</strong><span>Most absences first</span></div>
          <select class="pill-select" data-student-filter aria-label="Show students"><option value="all">All students</option><option value="follow-up">Need follow-up</option><option value="at risk">At risk</option><option value="dropped">Dropped</option><option value="good">Good standing</option></select></div>
        <div data-student-list></div>
      </section>
      <figure class="chart-card chart-card-wide"><div class="chart-card-head"><figcaption><strong>Attendance rate by section</strong><span>Present or late, out of Saturdays counted</span></figcaption></div>
        <div class="chart-area" data-chart-sections></div>
        <details class="chart-table"><summary>Show as table</summary><div class="table-wrap"><table><thead><tr><th>Section</th><th>Students</th>${programList.map((code) => `<th>${code}</th>`).join("")}<th>Rate</th><th>At risk</th><th>Dropped</th></tr></thead><tbody>${data.sections.map((section) => `<tr><td>${escapeHtml(section.name)}</td><td>${section.students}</td>${sectionPrograms(section).map((count) => `<td>${count}</td>`).join("")}<td>${percentText(section.rate)}</td><td>${section.atRisk}</td><td>${section.dropped}</td></tr>`).join("")}</tbody></table></div></details>
      </figure>
    </div>`;

  body.classList.remove("is-refreshing");
  body.removeAttribute("aria-busy");
  body.querySelectorAll("details.chart-table").forEach((details, index) => { details.open = Boolean(openTables[index]); });
  const list = body.querySelector("[data-student-list]");
  const filterSelect = body.querySelector("[data-student-filter]");
  body.querySelector("[data-follow-up]").addEventListener("click", () => {
    filterSelect.value = "follow-up";
    filterSelect.dispatchEvent(new Event("change"));
    filterSelect.focus({ preventScroll: true });
    filterSelect.closest(".chart-card").scrollIntoView({ block: "start", behavior: reduceMotion() ? "instant" : "smooth" });
  });
  let filter = panel.studentFilter;
  let showAll = false;
  filterSelect.value = filter;
  const renderList = () => {
    list.innerHTML = studentListTable(data.students, filter, showAll);
    bindStudentReportLinks(list);
    list.querySelector("[data-student-more]")?.addEventListener("click", () => { showAll = !showAll; renderList(); });
  };
  filterSelect.addEventListener("change", (event) => {
    filter = event.currentTarget.value;
    panel.studentFilter = filter;
    showAll = false;
    renderList();
  });
  renderList();

  // Charts are drawn to the width of their box, and again whenever that width changes
  // (the page fading in, a window resize, or the sidebar collapsing on small screens).
  panel.analyticsObserver?.disconnect();
  const charts = [
    [body.querySelector("[data-chart-sessions]"), (area) => drawSessionChart(area, data.sessions)],
    [body.querySelector("[data-chart-standing]"), (area) => drawStandingDonut(area, data.totals)],
    [body.querySelector("[data-chart-sections]"), (area) => drawSectionChart(area, data.sections)]
  ];
  const widths = new Map();
  const observer = new ResizeObserver(() => {
    if (!panel.isConnected) return observer.disconnect();
    for (const [area, draw] of charts) {
      const width = Math.round(area.clientWidth);
      if (!width || widths.get(area) === width) continue;
      widths.set(area, width);
      draw(area);
    }
  });
  charts.forEach(([area]) => observer.observe(area));
  panel.analyticsObserver = observer;
}

// ---------- Overall report (Excel) ----------

function reportSheet(name, headers, rows, numberColumns = []) {
  return {
    name,
    widths: headers.map((header) => Math.min(44, Math.max(10, header.length + 4))),
    merges: [],
    freezeRows: 1,
    titleRows: 1,
    rows: [
      { height: 20, cells: headers.map((header) => ({ value: header, style: 2 })) },
      ...rows.map((row) => ({ height: 18, cells: row.map((value, index) => ({ value: value ?? "", style: numberColumns.includes(index) || typeof value === "number" ? 4 : 5 })) }))
    ]
  };
}

function attendancePeriod(values) {
  if (values.period === "day") return [values.day, values.day];
  if (values.period === "year") return [`${values.year}-01-01`, `${values.year}-12-31`];
  if (values.period === "month") {
    const [year, month] = values.month.split("-").map(Number);
    return [`${values.month}-01`, new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)];
  }
  return [values.start, values.end];
}

function attendanceExportSheets(data) {
  const byStudent = new Map(data.students.map((student) => [student.id, student]));
  const scans = new Map(data.records.map((item) => [`${item.session_date}:${item.user_id}`, item]));
  const dates = new Set(data.sessions);
  const rows = [];
  const totals = [];
  const include = (day, student, record, status) => {
    rows.push([day, student.full_name, student.student_number || "", student.program, student.section_name || "",
      displayTimeOrBlank(record?.check_in), displayTimeOrBlank(record?.check_out), status]);
  };
  const displayTimeOrBlank = (time) => time ? displayTime(time) : "";
  for (const student of data.students) {
    const counts = { present: 0, late: 0, absent: 0 };
    for (const day of dates) {
      const scan = scans.get(`${day}:${student.id}`);
      if (scan && scan.status !== "voided") {
        if (scan.status in counts) counts[scan.status]++;
        include(day, student, scan, scan.status);
      } else if (day >= student.enrolled && day < data.today) {
        counts.absent++;
        include(day, student, null, scan ? "absent (voided)" : "absent");
      } else if (scan || day >= student.enrolled) {
        include(day, student, null, scan ? "voided" : "in progress");
      }
    }
    totals.push([student.full_name, student.student_number || "", student.section_name || "", student.program,
      counts.present, counts.late, counts.absent]);
  }
  for (const scan of data.records) {
    const student = byStudent.get(scan.user_id);
    if (student && !dates.has(scan.session_date)) include(scan.session_date, student, scan, scan.status);
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  const records = reportSheet("Daily attendance", ["Date", "Student", "School ID", "Program", "Section", "IN", "OUT", "Status"], rows);
  records.widths = [15, 36, 18, 16, 24, 16, 16, 20];
  const summary = reportSheet("Saturday totals", ["Student", "School ID", "Section", "Program", "Present", "Late", "Absent"], totals);
  summary.widths = [36, 18, 24, 16, 14, 14, 14];
  return [records, summary];
}

function openAttendanceExport() {
  const date = state.sessionDate || state.today;
  let ready;
  openFormModal({
    title: "Export attendance",
    description: "Includes all recorded scans. Only scheduled Saturdays count toward attendance totals.",
    fields: `<label class="field">Period<select name="period"><option value="day">Day</option><option value="month">Month</option><option value="year">Calendar year</option><option value="range">Custom dates</option></select></label>
      <label class="field" data-period="day">Date<input type="date" name="day" value="${date}" required></label>
      <label class="field" data-period="month">Month<input type="month" name="month" value="${date.slice(0, 7)}" pattern="[0-9]{4}-(0[1-9]|1[0-2])" required></label>
      <label class="field" data-period="year">Year<input type="number" min="2000" max="2100" name="year" value="${date.slice(0, 4)}" required></label>
      <div class="field-row" data-period="range"><label class="field">From<input type="date" name="start" value="${date}" required></label>
        <label class="field">Through<input type="date" name="end" value="${date}" required></label></div>
      <div class="export-summary" role="status"></div>`,
    submitLabel: "Preview report",
    onOpen(form) {
      const reset = () => {
        ready = null;
        form.querySelector(".export-summary").textContent = "";
        form.querySelector(".form-error").textContent = "";
        form.querySelector('[type="submit"]').textContent = "Preview report";
        for (const group of form.querySelectorAll("[data-period]")) {
          const hidden = group.dataset.period !== form.elements.period.value;
          group.classList.toggle("hidden", hidden);
          group.querySelectorAll("input").forEach((input) => { input.disabled = hidden; });
        }
      };
      form.addEventListener("input", reset);
      reset();
    },
    async onSubmit(values, form) {
      const [start, end] = attendancePeriod(values);
      if (ready && ready.start === start && ready.end === end) {
        downloadBlob(`nstp-attendance-${start}${start === end ? "" : "-to-" + end}.xlsx`, buildWorkbook(attendanceExportSheets(ready)));
        return;
      }
      const data = await request(`/api/attendance/export?${new URLSearchParams({ start, end })}`);
      if (attendancePeriod(Object.fromEntries(new FormData(form))).join() !== [start, end].join()) return false;
      if (!data.records.length && !data.sessions.length) throw new Error("No scans or scheduled sessions in this period.");
      ready = data;
      form.querySelector(".export-summary").innerHTML = `<strong>${escapeHtml(data.section)}</strong><p>${displayDate(start)}${start === end ? "" : " – " + displayDate(end)}</p>
        <p>${data.students.length} students · ${data.sessions.length} scheduled Saturdays · ${data.records.length} records</p>`;
      form.querySelector('[type="submit"]').textContent = "Download Excel";
      return false;
    }
  });
}

async function exportOverallReport(semester, schoolYear) {
  const query = termQuery(semester, schoolYear);
  const data = await request(`/api/analytics?records=1${query ? `&${query}` : ""}`);
  const { totals } = data;
  const generated = new Intl.DateTimeFormat("en-US", { timeZone: state.timeZone, dateStyle: "long", timeStyle: "short" }).format(new Date());
  const summaryRows = [
    ["School year", data.schoolYear ? schoolYearText(data.schoolYear) : "—"],
    ["Semester", data.semester === 1 ? "1st semester" : "2nd semester"],
    ["Period", `${displayDate(data.startDate)} to ${displayDate(data.endDate)}`],
    ["Data through", displayDate(data.asOf)],
    ["Scope", data.scope],
    ["Generated", `${generated} by ${state.user.fullName}`],
    ["Students", totals.students],
    ...programList.map((code) => [`${code} students`, data.programs.find((item) => item.name === code)?.students || 0]),
    ...studentCategoryNames.map((name) => [`${name} students`, totals.categories?.[name] || 0]),
    ["Saturdays held", totals.sessions],
    ["Attendance rate (%)", totals.rate ?? ""],
    ["Good standing (no absences)", totals.good],
    ["At risk (1–2 absences)", totals.atRisk],
    ["Dropped (3 or more absences)", totals.dropped],
    ["Assignments", totals.assignments],
    ["Submission rate (%)", totals.submissionRate ?? ""]
  ];
  const summary = {
    name: "Summary",
    widths: [32, 48],
    merges: ["A1:B1"],
    freezeRows: 0,
    titleRows: 0,
    rows: [
      { height: 22, cells: [{ value: "NSTP ATTENDANCE · OVERALL REPORT", style: 3 }, { value: "", style: 3 }] },
      ...summaryRows.map(([label, value]) => ({ height: 18, cells: [{ value: label, style: 2 }, { value, style: typeof value === "number" ? 4 : 5 }] }))
    ]
  };
  const time = (value) => (value ? displayTime(value) : "");
  const sheets = [
    summary,
    reportSheet("Saturdays", ["Date", "Enrolled", "Present", "Late", "Absent", "Attendance rate (%)", "Note"],
      data.sessions.map((session) => [session.date, session.enrolled, session.present, session.late, session.inProgress ? "" : session.absent,
        session.inProgress || !session.enrolled ? "" : Math.round(((session.present + session.late) / session.enrolled) * 1000) / 10, session.inProgress ? "In progress" : ""])),
    reportSheet("Sections", ["Section", "Students", ...programList, "Present", "Late", "Absent", "Attendance rate (%)", "At risk", "Dropped"],
      data.sections.map((section) => [section.name, section.students, ...sectionPrograms(section), section.present, section.late, section.absent, section.rate ?? "", section.atRisk, section.dropped])),
    reportSheet("Programs", ["Program", "Students", "Present", "Late", "Absent", "Attendance rate (%)", "At risk", "Dropped"],
      data.programs.map((program) => [program.name, program.students, program.present, program.late, program.absent, program.rate ?? "", program.atRisk, program.dropped])),
    reportSheet("Students", ["#", "Name", "Email", "School ID", "Program", "Category", "Course", "Year", "Section", "Saturdays counted", "Present", "Late", "Absent", "Absences (incl. lates)", "Attendance rate (%)", "Standing"],
      [...data.students].sort((a, b) => (a.section_name || "~").localeCompare(b.section_name || "~") || a.program.localeCompare(b.program) || sheetStudentName(a).localeCompare(sheetStudentName(b)))
        .map((student, index) => [index + 1, sheetStudentName(student), student.username, student.student_number || "", student.program, student.category || "", student.course || "", student.year_level ?? "", student.section_name || "",
          student.sessions, student.present, student.late, student.absent, student.absences, student.rate ?? "", student.standing === "good" ? "Good" : student.standing === "dropped" ? "Dropped" : "At risk"])),
    reportSheet("Attendance records", ["Date", "Name", "Email", "Program", "Category", "Section", "Time in", "Time out", "Status"],
      (data.records || []).map((record) => [record.date, sheetStudentName(record), record.username, record.program, record.category || "", record.section_name || "", time(record.check_in), time(record.check_out), record.status])),
    reportSheet("Assignments", ["Title", "Section", "Due date", "Submitted", "Expected", "Submission rate (%)", "Archived"],
      data.assignments.map((assignment) => [assignment.title, assignment.section_name, assignment.due_date || "", assignment.submitted, assignment.expected, assignment.rate ?? "", assignment.archived ? "Yes" : "No"]))
  ];
  sheets[4].widths = [5, 40, 30, 14, 9, 16, 12, 6, 22, 10, 9, 7, 8, 12, 12, 10];
  sheets[5].widths = [12, 40, 30, 9, 16, 22, 11, 11, 10];
  sheets[6].widths = [40, 22, 12, 11, 10, 14, 10];
  const scope = data.scope.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
  downloadBlob(`nstp-overall-report-sy${data.schoolYear}-${data.schoolYear + 1}-sem${data.semester}-${scope}-${data.asOf}.xlsx`, buildWorkbook(sheets));
  return { students: totals.students, records: (data.records || []).length };
}

function attendanceTable(students, own = false, allowVoid = false, allowVoidRequest = false, day, clock) {
  if (!students.length) return `<div class="empty">No student records are available yet. An administrator can create sections and add students.</div>`;
  const canOpenStudentReport = !own && ["admin", "facilitator"].includes(state.user.role);
  return `<div class="table-wrap day-table"><table><thead><tr>${own ? "<th>Date</th>" : "<th>Student</th>"}<th>Email / username</th>${own ? "" : "<th>Program</th><th>Section</th>"}<th>Semester</th><th>Attendance</th><th>IN</th><th>OUT</th><th>Late marks</th><th>Absences</th>${allowVoid || allowVoidRequest ? "<th>Action</th>" : ""}</tr></thead><tbody>${students.map((student) => `
    <tr>${own
      ? `<td><span class="person">${escapeHtml(displayDate(state.sessionDate))}</span></td>`
      : `<td>${canOpenStudentReport
        ? `<button type="button" class="student-profile-link" data-student-report="${Number(student.user_id)}">${escapeHtml(student.full_name)}</button>`
        : `<span class="person">${escapeHtml(student.full_name)}</span>`}</td>`}
      <td>${escapeHtml(student.username)}</td>${own ? "" : `<td>${escapeHtml(student.program || "—")}</td><td>${escapeHtml(student.section_name || "—")}</td>`}
      <td>${semesterLabel(student.semester)}</td>
      <td><span class="badge ${escapeHtml(attendanceBadgeClass(student))}">${escapeHtml(day ? attendanceLabel(student, day, clock) : student.attendance)}</span></td>
      <td>${escapeHtml(displayTime(student.check_in))}</td><td>${escapeHtml(displayTime(student.check_out))}</td>
      <td>${Number(student.lates || 0)}</td><td>${Number(student.absences || 0)}</td>
      ${allowVoid
        ? `<td>${student.void_request_status === "pending" ? `<span class="badge not-yet">Void requested</span> ` : ""}${student.can_void ? `<button class="btn btn-danger btn-small" data-void-attendance="${Number(student.user_id)}" data-void-name="${escapeHtml(student.full_name)}" data-void-number="${escapeHtml(student.username)}">Void</button>` : "—"}</td>`
        : allowVoidRequest
          ? `<td>${student.void_request_status === "pending"
            ? `<span class="badge not-yet">Pending staff review</span>`
            : student.attendance === "voided"
              ? `<span class="badge voided">Voided by staff</span>`
              : ["present", "late"].includes(student.attendanceMark)
                ? `${student.void_request_status === "rejected" ? `<span class="badge absent">Request declined</span> ` : ""}<button class="btn btn-secondary btn-small" data-request-void="${Number(student.user_id)}">Request void</button>`
                : "—"}</td>`
          : ""}</tr>`).join("")}</tbody></table></div>`;
}

function attendanceVoidRequestPanel(requests) {
  if (!requests.length) {
    return `<section class="panel void-summary"><h2>Student void requests</h2><span>No pending requests</span></section>`;
  }
  const content = `<div class="assignment-list">${requests.map((item) => `<article class="assignment-card">
        <div class="assignment-top"><div><h3>${escapeHtml(item.full_name)}</h3><div class="assignment-meta">${escapeHtml(item.username)} · ${escapeHtml(item.section_name || "—")} · ${escapeHtml(displayDate(item.session_date))}</div><div class="assignment-meta">Requested by ${escapeHtml(item.requested_by_name)} (${escapeHtml(item.requested_by_username)})</div></div><span class="badge not-yet">Pending</span></div>
        <p>Attendance: ${escapeHtml(item.status)} · IN ${escapeHtml(displayTime(item.check_in))} · OUT ${escapeHtml(displayTime(item.check_out))}</p>
        <div class="toolbar" style="margin-top:12px"><button class="btn btn-primary btn-small" data-review-void="${item.id}" data-void-decision="approved">Approve void</button><button class="btn btn-danger btn-small" data-review-void="${item.id}" data-void-decision="rejected">Reject request</button></div>
      </article>`).join("")}</div>`;
  return `<section class="panel"><div class="panel-head"><div><h2>Student void requests</h2><p>Approval voids the attendance record. Rejection leaves it unchanged.</p></div><span class="badge">${requests.length} pending</span></div>${content}</section>`;
}

function scannerAttendees(attendance, isStudentScanner) {
  if (!isStudentScanner) {
    return attendance.students.filter((student) => ["present", "late"].includes(student.attendanceMark));
  }
  return sectionAttendanceRows(attendance).map((student) => ({
    ...student,
    can_request_void: attendance.canRequestVoid === true
  }));
}

function sectionAttendanceRows(attendance) {
  const rows = attendance.sectionAttendance ?? attendance.voidableStudents;
  if (!Array.isArray(rows)) {
    throw new Error("The attendance response is missing section attendance. Refresh the page and try again.");
  }
  return rows;
}

function scannerAttendeeTable(students, isStudentScanner = false, date = "", requestTargetStudentId = null) {
  if (!students.length) return `<div class="empty">No students are marked present or late for this date.</div>`;
  const showVoidStatus = !isStudentScanner && ["admin", "facilitator"].includes(state.user.role);
  return `<div class="table-wrap"><table><thead><tr><th>Student</th><th>Email / username</th><th>Section</th><th>Semester</th><th>Status</th><th>IN</th><th>OUT</th>${isStudentScanner || showVoidStatus ? "<th>Action</th>" : ""}</tr></thead><tbody>${students.map((student) => `
    <tr><td><span class="person">${escapeHtml(student.full_name)}</span></td><td>${escapeHtml(student.username)}</td>
      <td>${escapeHtml(student.section_name || "—")}</td>
      <td>${semesterLabel(student.semester)}</td>
      <td><span class="badge ${escapeHtml(attendanceBadgeClass(student))}">${escapeHtml(student.attendance)}</span></td>
      <td>${escapeHtml(displayTime(student.check_in))}</td><td>${escapeHtml(displayTime(student.check_out))}</td>
      ${isStudentScanner ? `<td>${student.void_request_status === "pending"
          ? `<span class="badge not-yet">Pending staff review</span>`
          : student.user_id === requestTargetStudentId && student.can_request_void
            ? `${student.void_request_status === "rejected" ? `<span class="badge absent">Request declined</span> ` : ""}<button class="btn btn-secondary btn-small" data-scanner-request-void="${Number(student.user_id)}" data-student-name="${escapeHtml(student.full_name)}" data-session-date="${escapeHtml(date)}">Request void</button>`
            : "—"
        }</td>` : showVoidStatus ? `<td>${student.void_request_status === "pending" ? `<span class="badge not-yet">Void requested</span>` : "—"}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
}

function semesterAttendanceTable(students) {
  if (!students.length) return `<div class="empty">No student accounts are available for this attendance report.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Student</th><th>Email / username</th><th>Section</th><th>Sessions counted</th><th>Present</th><th>Late</th><th>Absences</th><th>Attendance rate</th><th>Semester standing</th></tr></thead><tbody>${students.map((student) => `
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

// School years are named by their first year: 2026 is S.Y. 2026–2027 (June to June).
function schoolYearText(year) {
  return `S.Y. ${Number(year)}–${Number(year) + 1}`;
}

function schoolYearOptions(selected) {
  // Newest first, so last school year sits right under the current one.
  const years = [...new Set([...(state.schoolYears || []), Number(selected)].filter(Number.isInteger))].sort((a, b) => b - a);
  const note = (year) => year === state.schoolYear ? " (current)" : year === state.schoolYear + 1 ? " (next)" : year === state.schoolYear - 1 ? " (last year)" : "";
  return years.map((year) => `<option value="${year}" ${year === Number(selected) ? "selected" : ""}>${schoolYearText(year)}${note(year)}</option>`).join("");
}

// One School year drop bar above the pages that show a school year (Overview analytics,
// Attendance semester summary, Session times). Picking a year reloads the page for that year.
const schoolYearViews = ["overview", "attendance", "schedule"];

function viewedSchoolYear() {
  // Students always see the current school year; the School year drop bar is for staff only.
  if (state.user?.role === "student") return state.schoolYear;
  return state.viewSchoolYear ?? state.schoolYear;
}

function schoolYearBarMarkup() {
  if (!state.schoolYear || !schoolYearViews.includes(state.activeView)) return "";
  if (state.user.role === "student") return "";
  const year = viewedSchoolYear();
  const current = year === state.schoolYear;
  return `<div class="school-year-bar${current ? "" : " is-past"}" role="region" aria-label="School year">
        <span class="school-year-bar-icon" aria-hidden="true">${icons.schedule}</span>
        <label for="school-year-bar-select">School year</label>
        <select id="school-year-bar-select">${schoolYearOptions(year)}</select>
        ${current ? "" : `<span class="school-year-bar-note">Showing ${escapeHtml(schoolYearText(year))}, not the current school year.</span>
        <button type="button" class="btn btn-secondary btn-small" id="school-year-bar-reset">Back to ${escapeHtml(schoolYearText(state.schoolYear))}</button>`}
      </div>`;
}

function bindSchoolYearBar() {
  const choose = (year) => {
    state.viewSchoolYear = Number(year);
    sessionStorage.setItem("nstp-school-year", String(state.viewSchoolYear));
    renderPortal().catch((error) => console.error(error));
  };
  document.getElementById("school-year-bar-select")?.addEventListener("change", (event) => choose(event.target.value));
  document.getElementById("school-year-bar-reset")?.addEventListener("click", () => choose(state.schoolYear));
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
  const noSessionCount = Array.isArray(semester.noSessionDates) ? semester.noSessionDates.length : 0;
  const sessionNote = noSessionCount ? ` (${noSessionCount} Saturday${noSessionCount === 1 ? "" : "s"} without a session)` : "";
  return `${semester.schoolYear ? `${schoolYearText(semester.schoolYear)} · ` : ""}${displayDate(semester.startDate)}–${displayDate(semester.endDate)} · ${Number(semester.scheduledSaturdays)} session Saturdays in term${sessionNote} · ${progress}${assignmentNote}`;
}

function bindRosterFilters(panel, students) {
  const table = panel.querySelector(".day-table");
  const rows = [...table.querySelectorAll("tbody tr")];
  const options = [...new Set(students.map((student) => student.dropped ? "dropped" : student.attendance))];
  table.insertAdjacentHTML("beforebegin", `<div class="roster-filters">
    <input type="search" aria-label="Search session roster" placeholder="Name, email, program or section">
    <select aria-label="Filter attendance"><option value="">All statuses</option>${options.map((mark) =>
      `<option value="${escapeHtml(mark)}">${escapeHtml(mark === "not yet" ? "Not checked in" : mark === "time out" ? "Missing check-out" : mark[0].toUpperCase() + mark.slice(1))}</option>`).join("")}</select>
    <button type="button" class="btn btn-secondary btn-small" aria-pressed="false">More columns</button>
    <span role="status"></span></div>`);
  const tools = table.previousElementSibling;
  const search = tools.querySelector("input");
  const status = tools.querySelector("select");
  const more = tools.querySelector("button");
  const keys = students.map((item) => [item.full_name, item.username, item.program, item.section_name].join(" ").toLowerCase());
  const filter = () => {
    const query = search.value.trim().toLowerCase();
    let count = 0;
    rows.forEach((row, i) => {
      const mark = students[i].dropped ? "dropped" : students[i].attendance;
      const match = keys[i].includes(query) && (!status.value || status.value === mark);
      row.classList.toggle("hidden", !match);
      if (match) count++;
    });
    tools.querySelector("[role=status]").textContent = count ? `${count} of ${rows.length} ${rows.length === 1 ? "student" : "students"}` : "No matching students";
  };
  search.addEventListener("input", filter);
  status.addEventListener("change", filter);
  table.classList.add("compact-day");
  more.addEventListener("click", () => {
    const compact = table.classList.toggle("compact-day");
    more.setAttribute("aria-pressed", String(!compact));
    more.textContent = compact ? "More columns" : "Fewer columns";
  });
  filter();
}

async function renderAttendance(main) {
  // Every role picks Saturday session dates, the same way admins do.
  if (!isSaturday(state.sessionDate)) state.sessionDate = saturdayOnOrBefore(state.sessionDate);
  const [students, semester, clock] = await Promise.all([
    request(`/api/attendance?date=${encodeURIComponent(state.sessionDate)}`),
    request(`/api/attendance/semester?${termQuery("", viewedSchoolYear())}`),
    request("/api/today")
  ]);
  const own = state.user.role === "student";
  const canRequestVoid = own && students.canRequestVoid === true;
  const sectionAttendance = own && state.user.canScan ? sectionAttendanceRows(students) : [];
  const voidRequestPanel = own
    ? canRequestVoid
      ? ""
      : `<section class="panel"><div class="form-error">Student void requests are unavailable on this server version. Restart the server to enable them.</div></section>`
    : Array.isArray(students.voidRequests)
      ? attendanceVoidRequestPanel(students.voidRequests)
      : `<section class="panel form-error">Void-request review is unavailable. Restart the server to load the latest attendance API.</section>`;
  main.innerHTML = `${heading("Attendance", own ? "View your Saturday check-ins and semester standing." : "Review check-ins and semester standing for Saturday sessions.")}
    ${own ? `<section class="panel attendance-pass">
      <div class="pass-intro"><div class="pass-identity" aria-hidden="true"><img src="/nstp-seal.webp" width="40" height="40" alt="">NSTP Attendance</div><h2>My attendance codes</h2><strong>${escapeHtml(state.user.username)}</strong>
        <p>Show either code to authorized staff or give them your email or username.</p></div>
      <div class="code-grid">
        <div class="code-card"><strong>QR code</strong><img src="/api/qr/${encodeURIComponent(state.user.id)}" alt="Your attendance QR code"><a class="btn btn-primary btn-small" href="/api/qr/${encodeURIComponent(state.user.id)}" download="nstp-qr-${encodeURIComponent(state.user.id)}.png">${icons.download}<span>Download QR</span></a></div>
        <div class="code-card"><strong>Code 128 barcode</strong><img class="barcode-image" src="/api/barcode/${encodeURIComponent(state.user.id)}" alt="Your attendance barcode"><a class="btn btn-primary btn-small" href="/api/barcode/${encodeURIComponent(state.user.id)}" download="nstp-barcode-${encodeURIComponent(state.user.id)}.png">${icons.download}<span>Download barcode</span></a></div>
      </div>
    </section>` : ""}
    ${voidRequestPanel}
    <section class="panel attendance-roster"><div class="panel-head"><div><h2>${own ? "My record" : "Session roster"}</h2><p>One check-in and one check-out per student each day.</p></div><div class="toolbar"><label class="attendance-date-filter-control" for="session-date"><span>Session date</span><input class="date-input attendance-date-filter" id="session-date" type="date" value="${escapeHtml(state.sessionDate)}"></label>${own ? "" : `<button type="button" class="btn btn-secondary btn-small" data-export-dates>${icons.download}<span>Export by date</span></button>`}${state.user.role === "admin" ? `<button class="btn btn-primary btn-small" id="scan-shortcut">${icons.scanner}<span>Scan QR</span></button>` : ""}</div></div>
    ${students.noSession ? `<div class="no-session-note" role="status"><span class="no-session-icon" aria-hidden="true">${icons.schedule}</span><div><strong>No session on ${escapeHtml(longDate(students.date))}</strong><span>${escapeHtml(students.noSession.reason)}${students.noSession.source === "holiday" ? " (holiday)" : ""}. Nobody is marked absent for this date${state.user.role === "admin" ? "; to hold a session anyway, open Session times." : "."}</span></div></div>` : ""}
    <div id="attendance-message" class="form-success"></div><div id="attendance-error" class="form-error"></div>${attendanceTable(students.students, own, !own && students.canVoidSection, canRequestVoid, students, clock)}</section>
    ${own && state.user.canScan ? `<section class="panel"><div class="panel-head"><div><h2>Section attendance</h2><p>View active check-ins in your section. Only facilitators and admins can void records.</p></div></div>
      ${sectionAttendance.length
        ? attendanceTable(sectionAttendance, false, false)
        : `<div class="empty">There are no active attendance records for this date.</div>`}
    </section>` : ""}
    <section class="panel" id="semester-report"><div class="panel-head"><div><h2 id="semester-report-title">${escapeHtml(semesterReportTitle(semester.semester, own))}</h2><p id="semester-report-details">${escapeHtml(semesterReportDetails(semester))}</p></div>
      <div class="toolbar"><label for="semester-select">Semester</label><select class="date-input" id="semester-select" aria-label="Semester"><option value="1" ${semester.semester === 1 ? "selected" : ""}>1st Semester</option><option value="2" ${semester.semester === 2 ? "selected" : ""}>2nd Semester</option></select></div>
    </div>
      <div id="semester-report-error" class="form-error"></div><div id="semester-report-table">${semesterAttendanceTable(semester.students)}</div>
    </section>`;
  bindStudentReportLinks(main);
  main.querySelector("[data-export-dates]")?.addEventListener("click", openAttendanceExport);
  if (!own && students.students.length) bindRosterFilters(main.querySelector(".attendance-roster"), students.students);
  let selectedSemester = semester.semester;
  const semesterSelect = document.getElementById("semester-select");
  const loadSemesterReport = async () => {
    semesterSelect.disabled = true;
    try {
      const report = await request(`/api/attendance/semester?${termQuery(semesterSelect.value, viewedSchoolYear())}`);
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
  };
  semesterSelect.addEventListener("change", loadSemesterReport);
  document.querySelectorAll("[data-request-void]").forEach((button) => button.addEventListener("click", async () => {
    if (!window.confirm("Submit a void request for this attendance? It will remain active until staff reviews it.")) return;
    button.disabled = true;
    try {
      await request(`/api/attendance/${button.dataset.requestVoid}/void-request`, {
        method: "POST",
        body: { date: state.sessionDate }
      });
      await renderAttendance(main);
      document.getElementById("attendance-message").textContent = "Void request submitted. Your attendance remains active until staff reviews it.";
    } catch (error) {
      document.getElementById("attendance-error").textContent = errorText(error);
      button.disabled = false;
    }
  }));
  document.querySelectorAll("[data-review-void]").forEach((button) => button.addEventListener("click", async () => {
    const status = button.dataset.voidDecision;
    if (status === "approved" && !window.confirm("Approve this request and void the attendance?")) return;
    button.disabled = true;
    try {
      const result = await request(`/api/attendance/void-requests/${button.dataset.reviewVoid}`, {
        method: "PATCH",
        body: { status }
      });
      await renderAttendance(main);
      document.getElementById("attendance-message").textContent =
        status === "approved" ? `${result.student}'s attendance has been voided.` : `Void request for ${result.student} was rejected.`;
    } catch (error) {
      document.getElementById("attendance-error").textContent = errorText(error);
      button.disabled = false;
    }
  }));
  document.querySelectorAll("[data-void-attendance]").forEach((button) => button.addEventListener("click", async () => {
    const studentName = button.dataset.voidName;
    const studentNumber = button.dataset.voidNumber;
    if (!window.confirm(`Void ${studentName} (${studentNumber})'s attendance for ${displayDate(state.sessionDate)}? The record will remain visible as voided.`)) return;
    button.disabled = true;
    try {
      const data = await request(`/api/attendance/${button.dataset.voidAttendance}/void`, {
        method: "POST",
        body: { date: state.sessionDate }
      });
      await renderAttendance(main);
      document.getElementById("attendance-message").textContent = `${data.student} (${studentNumber})'s attendance has been voided.`;
    } catch (error) {
      document.getElementById("attendance-error").textContent = errorText(error);
      button.disabled = false;
    }
  }));
  makeSaturdayOnly(document.getElementById("session-date"));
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
  state.scannerCleanup?.();
  state.scannerCleanup = null;
  state.scannerResize?.disconnect();
  state.scannerResize = null;
  if (!state.scanner) return;
  if (state.scanner.isScanning) await state.scanner.stop();
  state.scanner.clear();
  state.scanner = null;
}

// Views a user can open: the menu items, plus the admin scanner, which opens from "Scan QR" on Attendance.
function availablePortalViews() {
  const views = portalNavigation().map(([view]) => view);
  if (state.user?.role === "admin" && !views.includes("scanner")) views.push("scanner");
  return views;
}

async function switchView(view, { updateHistory = true } = {}) {
  view = normalizePortalView(view);
  if (!availablePortalViews().includes(view)) view = "overview";
  if (view === state.activeView) {
    if (view === "submissions") await renderView();
    return;
  }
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
  const requestedView = normalizePortalView(window.location.hash.slice(1));
  const availableViews = availablePortalViews();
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

function normalizePortalView(view) {
  if (view === "assignments" || view === "excuses" || view === "archives") {
    state.activeSubmissionTab = view;
    return "submissions";
  }
  if (view === "assignment-index") {
    state.activeSubmissionTab = "index";
    return "submissions";
  }
  return view;
}

async function renderSessionSchedule(main) {
  let selectedDate = isSaturday(state.sessionDate) ? state.sessionDate : saturdayOnOrBefore(state.sessionDate);
  let schedules;
  try {
    schedules = Object.fromEntries(await Promise.all(programList.map(async (program) => [
      program,
      await request(`/api/session-schedule?date=${encodeURIComponent(selectedDate)}&program=${program}`)
    ])));
  } catch (error) {
    main.innerHTML = `<div class="panel form-error">${escapeHtml(errorText(error))}</div>`;
    return;
  }
  const renderScheduleForm = (program, values) => `
    <form class="session-schedule-form" data-program="${program}">
      <h3>${program} schedule</h3>
      <div class="field-row">
        <label class="field">Check-in opens<input name="checkInStart" type="time" required value="${escapeHtml(values.checkInStart)}"></label>
        <label class="field">On-time through<input name="onTimeUntil" type="time" required value="${escapeHtml(values.onTimeUntil)}"></label>
      </div>
      <div class="field-row">
        <label class="field">Check-out opens<input name="checkOutStart" type="time" required value="${escapeHtml(values.checkOutStart)}"></label>
        <label class="field">Check-out closes<input name="checkOutEnd" type="time" required value="${escapeHtml(values.checkOutEnd)}"></label>
      </div>
      <div class="form-success schedule-message" role="status">${values.configured ? "Custom times are saved for this date." : "This date is using the default times."}</div>
      <button class="btn btn-primary" type="submit">Save ${program} times</button>
    </form>`;
  const setScheduleForms = () => {
    document.getElementById("schedule-forms").innerHTML =
      programList.map((program) => renderScheduleForm(program, schedules[program])).join("");
    document.querySelectorAll(".session-schedule-form").forEach((form) => {
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const program = form.dataset.program;
        const message = form.querySelector(".schedule-message");
        message.textContent = "";
        message.className = "schedule-message";
        try {
          schedules[program] = await request("/api/session-schedule", {
            method: "PUT",
            body: { date: selectedDate, program, ...Object.fromEntries(new FormData(form)) }
          });
          message.textContent = `Times saved for ${program} on ${displayDate(selectedDate)}.`;
          message.className = "form-success schedule-message";
        } catch (error) {
          message.textContent = errorText(error);
          message.className = "form-error schedule-message";
        }
      });
    });
  };
  main.innerHTML = `${heading("Attendance session times", "Set a check-in and check-out schedule for any attendance date.")}
    <section class="panel">
      <div class="panel-head"><div><h2>Session schedule</h2><p>Unconfigured dates use the default times shown below.</p></div>
        <div class="field"><label for="schedule-date">Attendance date (Saturday)</label><input class="date-input" id="schedule-date" type="date" value="${escapeHtml(selectedDate)}"></div>
      </div>
      <div id="session-day" class="session-day" aria-live="polite"></div>
      <p class="subtle">Late check-ins remain accepted after the on-time time. Check-out is allowed only within its configured time range.</p>
      <div id="schedule-forms" class="assignment-list"></div>
    </section>
    <section class="panel" id="no-session-panel">
      <div class="panel-head"><div><h2>Saturdays without a session</h2><p>Philippine holidays that fall on a Saturday have no session automatically. Mark other Saturdays (typhoons, Eid'l Fitr, school events) from the attendance date above. Absences are never counted for these dates.</p></div>
        <div class="analytics-actions"><select class="pill-select" id="no-session-semester" aria-label="Semester"><option value="1">1st semester</option><option value="2">2nd semester</option></select></div></div>
      <div id="no-session-list"></div>
    </section>`;
  setScheduleForms();
  const dateInput = document.getElementById("schedule-date");
  makeSaturdayOnly(dateInput);
  const sessionDayLabel = (day) => day.session
    ? day.source === "held" ? `Session held on a holiday (${day.holiday})` : "Regular Saturday session"
    : `No session · ${day.reason}`;
  const drawSessionDay = (day) => {
    const box = document.getElementById("session-day");
    box.className = `session-day ${day.session ? "is-session" : "is-off"}`;
    box.innerHTML = `<div class="session-day-text"><span class="session-day-dot" aria-hidden="true"></span><div><strong>${escapeHtml(longDate(day.date))}</strong><span>${escapeHtml(sessionDayLabel(day))}</span></div></div>
      ${day.session
        ? `<form class="session-off-form"><label class="sr-only" for="no-session-reason">Reason for no session</label><input id="no-session-reason" name="reason" maxlength="120" placeholder="Reason, e.g. Typhoon or school event" value="${escapeHtml(day.holiday || "")}"><button class="btn btn-secondary btn-small" type="submit">Mark as no session</button></form>`
        : `<button class="btn btn-secondary btn-small" type="button" data-hold-session>${day.source === "holiday" ? "Hold a session anyway" : "Restore the session"}</button>`}
      <div class="form-error session-day-error"></div>`;
    const save = async (noSession, reason = "") => {
      const error = box.querySelector(".session-day-error");
      error.textContent = "";
      box.querySelectorAll("button").forEach((button) => { button.disabled = true; });
      try {
        const updated = await request("/api/session-calendar", { method: "PUT", body: { date: day.date, noSession, reason } });
        drawSessionDay({ ...day, ...updated });
        showToast(updated.session ? `${longDate(day.date)} has a session.` : `${longDate(day.date)} has no session: ${updated.reason}.`);
        await loadNoSessionList();
      } catch (failure) {
        error.textContent = errorText(failure);
        box.querySelectorAll("button").forEach((button) => { button.disabled = false; });
      }
    };
    box.querySelector(".session-off-form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      save(true, event.currentTarget.elements.reason.value);
    });
    box.querySelector("[data-hold-session]")?.addEventListener("click", () => save(false));
  };
  const loadSessionDay = async (date) => {
    try {
      drawSessionDay((await request(`/api/session-calendar?date=${encodeURIComponent(date)}`)).day);
    } catch (failure) {
      document.getElementById("session-day").innerHTML = `<div class="form-error">${escapeHtml(errorText(failure))}</div>`;
    }
  };
  const semesterPick = document.getElementById("no-session-semester");
  const loadNoSessionList = async () => {
    const list = document.getElementById("no-session-list");
    try {
      const calendar = await request(`/api/session-calendar?${termQuery(semesterPick.value, viewedSchoolYear())}`);
      const rows = calendar.saturdays.filter((day) => !day.session || day.source === "held");
      const sessions = calendar.saturdays.filter((day) => day.session).length;
      list.innerHTML = `<p class="subtle no-session-summary">${escapeHtml(schoolYearText(calendar.schoolYear))} · ${escapeHtml(displayDate(calendar.startDate))}–${escapeHtml(displayDate(calendar.endDate))} · ${sessions} session Saturday${sessions === 1 ? "" : "s"} · ${calendar.saturdays.length - sessions} without a session</p>${rows.length
        ? `<div class="table-wrap"><table><thead><tr><th>Saturday</th><th>Reason</th><th>Type</th><th>Action</th></tr></thead><tbody>${rows.map((day) => `<tr>
          <td><button class="student-profile-link" type="button" data-pick-saturday="${escapeHtml(day.date)}">${escapeHtml(longDate(day.date))}</button></td>
          <td>${escapeHtml(day.session ? day.holiday : day.reason)}</td>
          <td><span class="badge ${day.session ? "present" : "no-session"}">${day.session ? "Holiday · session held" : day.source === "holiday" ? "Holiday" : "Set by admin"}</span></td>
          <td><button class="btn btn-secondary btn-small" type="button" data-toggle-saturday="${escapeHtml(day.date)}" data-no-session="${day.session ? "true" : "false"}">${day.session ? "Cancel the session" : day.source === "holiday" ? "Hold a session anyway" : "Restore the session"}</button></td></tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">Every Saturday this semester has a session.</div>`}`;
      list.querySelectorAll("[data-pick-saturday]").forEach((button) => button.addEventListener("click", () => {
        dateInput.value = button.dataset.pickSaturday;
        dateInput.dispatchEvent(new Event("change", { bubbles: true }));
        dateInput.scrollIntoView({ behavior: "smooth", block: "center" });
      }));
      list.querySelectorAll("[data-toggle-saturday]").forEach((button) => button.addEventListener("click", async () => {
        button.disabled = true;
        const day = calendar.saturdays.find((item) => item.date === button.dataset.toggleSaturday);
        try {
          const noSession = button.dataset.noSession === "true";
          const updated = await request("/api/session-calendar", { method: "PUT", body: { date: day.date, noSession, reason: noSession ? day.holiday || "" : "" } });
          showToast(updated.session ? `${longDate(day.date)} has a session.` : `${longDate(day.date)} has no session: ${updated.reason}.`);
          await loadNoSessionList();
          if (day.date === selectedDate) await loadSessionDay(selectedDate);
        } catch (failure) {
          showToast(errorText(failure), "bad");
          button.disabled = false;
        }
      }));
    } catch (failure) {
      list.innerHTML = `<div class="form-error">${escapeHtml(errorText(failure))}</div>`;
    }
  };
  semesterPick.addEventListener("change", loadNoSessionList);
  request(`/api/session-calendar?date=${encodeURIComponent(selectedDate)}`).then((calendar) => {
    semesterPick.value = String(calendar.semester);
    drawSessionDay(calendar.day);
    return loadNoSessionList();
  }).catch((failure) => {
    document.getElementById("session-day").innerHTML = `<div class="form-error">${escapeHtml(errorText(failure))}</div>`;
  });
  dateInput.addEventListener("change", async () => {
    const chosen = dateInput.value;
    if (!chosen) return;
    try {
      const updatedSchedules = await Promise.all(programList.map(async (program) => [
        program,
        await request(`/api/session-schedule?date=${encodeURIComponent(chosen)}&program=${program}`)
      ]));
      schedules = Object.fromEntries(updatedSchedules);
      selectedDate = chosen;
      state.sessionDate = chosen;
      setScheduleForms();
      await loadSessionDay(chosen);
    } catch (error) {
      dateInput.value = selectedDate;
      window.alert(`Unable to load program schedules: ${errorText(error)}`);
    }
  });
}

// Start the camera library alongside scanner data, never on the sign-in page.
// A failed download leaves manual entry available and can be retried on click.
let scannerLibrary;
function loadScannerLibrary() {
  if (!scannerLibrary) {
    scannerLibrary = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/vendor/html5-qrcode.min.js";
      script.onload = () => resolve();
      script.onerror = () => {
        scannerLibrary = null;
        script.remove();
        reject(new Error("Camera tools could not load. Try again or use manual entry."));
      };
      document.head.appendChild(script);
    });
  }
  return scannerLibrary;
}

function startScannerClock(element, offset) {
  const date = new Intl.DateTimeFormat("en-PH", { timeZone: state.timeZone, weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const time = new Intl.DateTimeFormat("en-US", { timeZone: state.timeZone, hour: "numeric", minute: "2-digit", second: "2-digit" });
  const dateText = document.createTextNode("");
  const timeText = document.createTextNode("");
  element.querySelector("span").append(dateText);
  element.querySelector("strong").append(timeText);
  const tick = () => {
    if (!element.isConnected) return;
    const now = new Date(Date.now() + offset);
    element.dateTime = now.toISOString();
    dateText.data = date.format(now);
    timeText.data = time.format(now);
    setTimeout(tick, 1000 - now.getMilliseconds());
  };
  tick();
}

async function renderScanner(main) {
  loadScannerLibrary().catch(() => {});
  const isStudentScanner = state.user.role === "student";
  const isFacilitatorScanner = state.user.role === "facilitator";
  const isSectionScanner = isStudentScanner || isFacilitatorScanner;
  const today = await request("/api/today");
  let scanDate = today.date;
  state.today = today.date;
  const serverOffset = Date.parse(today.serverTime) - Date.now();
  const attendance = await request(`/api/attendance?date=${encodeURIComponent(scanDate)}`);
  const schedules = attendance.schedules;
  const scheduledPrograms = Object.keys(schedules);
  const attendees = scannerAttendees(attendance, isStudentScanner);
  main.innerHTML = `${heading(
    isSectionScanner ? "Section attendance scanner" : "Code check-in",
    isSectionScanner
      ? `Scan QR codes or barcodes for students in ${state.user.sectionName || "your section"}.`
      : "Scan a student's QR code, app barcode, or school ID card barcode for IN or OUT on any day.",
    isStudentScanner ? "Facilitator-authorized scanner" : isFacilitatorScanner ? "Facilitator scanner" : "Admin scanner"
  )}
    <div class="scanner-grid">
      <dialog open class="panel camera-panel" id="camera-panel" aria-labelledby="camera-title">
        <div class="panel-head"><div><h2 id="camera-title">Camera scanner</h2><p class="scan-meta"><span id="scan-connection" role="status"></span><span id="scan-total">${attendees.length} attended</span></p></div>
          <button type="button" class="btn btn-secondary btn-small" id="expand-scanner" aria-pressed="false">Full screen</button>
        </div>
        <div class="scan-options">
          <select aria-label="Scan action" id="scan-action"><option value="in">Attendance IN</option><option value="out">Attendance OUT</option></select>
          <select aria-label="Semester for this attendance" id="scan-semester"><option value="1" ${today.semester === 1 ? "selected" : ""}>1st Semester</option><option value="2" ${today.semester === 2 ? "selected" : ""}>2nd Semester</option></select>
        </div>
        <time class="scanner-clock" title="${escapeHtml(state.timeZone)}"><span></span><strong></strong></time>
        <div class="scanner-box">
          <div class="camera-frame">
            <div id="qr-reader"></div>
            <div id="scan-target" class="scan-target" aria-hidden="true"></div>
          </div>
        </div>
        <div class="toolbar" style="margin-top:12px"><button class="btn btn-primary" id="start-camera">Start camera</button><button class="btn btn-secondary" id="stop-camera" disabled>Stop camera</button><button class="btn btn-secondary" id="flip-camera" type="button" disabled title="Mirror the camera picture if it looks reversed">Flip view</button><button class="btn btn-secondary hidden" id="switch-camera" type="button" disabled title="Use another camera, for example the back camera">Switch camera</button></div>
        <div id="scan-result" class="scan-result" role="status" aria-atomic="true">${attendance.noSession ? `No session today · ${escapeHtml(attendance.noSession.reason)}` : "Start the camera and allow access, or enter a student ID manually."}</div>
      </dialog>
      <section class="panel"><h2>${isStudentScanner ? "Scan classmates" : "Record attendance"}</h2>
        ${scheduledPrograms.map((program) => `<p class="subtle"><strong>${program}</strong>: check-in ${escapeHtml(displayTime(schedules[program].checkInStart))}–${escapeHtml(displayTime(schedules[program].onTimeUntil))}; check-out ${escapeHtml(displayTime(schedules[program].checkOutStart))}–${escapeHtml(displayTime(schedules[program].checkOutEnd))}.</p>`).join("")}
        <p class="subtle">${escapeHtml(schoolYearText(today.schoolYear ?? state.schoolYear))} · An OUT scan without a same-day IN counts as late during check-out.</p>
        <div class="field"><label for="manual-student-id">Student email, username, or school ID number</label><input id="manual-student-id" autocomplete="off" inputmode="text" placeholder="For example, student@school.edu or 2023660"></div>
        <button class="btn btn-secondary btn-block" id="manual-scan">Record attendance</button>
        <p class="auth-foot">${isStudentScanner ? "Your facilitator granted scanner access for this section. Your permission can be revoked at any time." : isFacilitatorScanner ? "You can record attendance only for students in your assigned section. Use Scanner access to authorize one student helper." : "Supported camera codes: app QR codes and barcodes, and school ID card barcodes (Code 128, Code 39, EAN, UPC, ITF). Hold ID cards flat so the whole barcode fits inside the frame."}</p>
      </section>
    </div>
    <section class="panel"><div class="panel-head"><div><h2>Attended students</h2><p id="scanner-session-date">Attendance recorded for ${escapeHtml(displayDate(scanDate))}.</p></div><span class="badge" id="scanner-attendee-count">${attendees.length} attended</span></div>
      <div id="scanner-attendee-message" class="form-success"></div><div id="scanner-attendee-error" class="form-error"></div><div id="scanner-attendee-list">${scannerAttendeeTable(attendees, isStudentScanner, scanDate)}</div>
    </section>`;
  const result = document.getElementById("scan-result");
  const start = document.getElementById("start-camera");
  const stop = document.getElementById("stop-camera");
  const cameraPanel = document.getElementById("camera-panel");
  const expand = cameraPanel.querySelector("#expand-scanner");
  const connection = cameraPanel.querySelector("#scan-connection");
  const actionSelect = cameraPanel.querySelector("#scan-action");
  const semesterSelect = cameraPanel.querySelector("#scan-semester");
  const manual = main.querySelector("#manual-scan");
  const manualId = main.querySelector("#manual-student-id");
  const listeners = new AbortController();
  const listen = (node, event, handle) => node.addEventListener(event, handle, { signal: listeners.signal });
  function showConnection() {
    connection.textContent = navigator.onLine ? "Online" : "Offline · scans paused";
    connection.classList.toggle("offline", !navigator.onLine);
    manual.disabled = !navigator.onLine || busy;
  }
  let busy = false;
  showConnection();
  listen(window, "offline", showConnection);
  listen(window, "online", showConnection);
  // Fill the viewport without remounting the video or requiring native fullscreen support.
  function toggleFocus(active) {
    if (active === cameraPanel.classList.contains("scan-focus")) return;
    cameraPanel.close();
    cameraPanel.classList.toggle("scan-focus", active);
    if (active) cameraPanel.showModal();
    else cameraPanel.show();
    expand.textContent = active ? "Exit full screen" : "Full screen";
    expand.setAttribute("aria-pressed", String(active));
    expand.focus({ preventScroll: true });
  }
  listen(expand, "click", () => {
    toggleFocus(!cameraPanel.classList.contains("scan-focus"));
  });
  listen(cameraPanel, "cancel", (event) => {
    event.preventDefault();
    toggleFocus(false);
  });
  state.scannerCleanup = () => {
    listeners.abort();
    clearTimeout(targetResetTimer);
    toggleFocus(false);
  };
  manualId.addEventListener("keydown", (event) => {
    if (event.key === "Enter") manual.click();
  });
  startScannerClock(cameraPanel.querySelector(".scanner-clock"), serverOffset || 0);
  // Bring the camera, its buttons, and the scan result into the middle of the screen (no scrolling needed on phones).
  requestAnimationFrame(() => centerInViewport(cameraPanel));
  let lastScannedStudentId = null;
  let lastScannedToken = "";
  let lastScannedAt = 0;
  let targetResetTimer;
  actionSelect.addEventListener("change", () => { lastScannedToken = ""; });
  async function refreshAttendees() {
    const updatedAttendance = await request(`/api/attendance?date=${encodeURIComponent(scanDate)}`);
    const updatedAttendees = scannerAttendees(updatedAttendance, isStudentScanner);
    if (!cameraPanel.isConnected) return;
    main.querySelector("#scan-total").textContent = `${updatedAttendees.length} attended`;
    document.getElementById("scanner-attendee-count").textContent = `${updatedAttendees.length} attended`;
    document.getElementById("scanner-attendee-list").innerHTML =
      scannerAttendeeTable(updatedAttendees, isStudentScanner, scanDate, lastScannedStudentId);
  }
  function handleDecodedCode(token) {
    if (!navigator.onLine || busy || !cameraPanel.isConnected) return;
    const now = Date.now();
    const repeated = token === lastScannedToken && now - lastScannedAt < 3000;
    lastScannedToken = token;
    lastScannedAt = now;
    if (repeated) return;
    const target = cameraPanel.querySelector("#scan-target");
    target.classList.add("scan-target-read");
    clearTimeout(targetResetTimer);
    targetResetTimer = setTimeout(() => target.classList.remove("scan-target-read"), 1200);
    submitScan(token);
  }
  async function submitScan(code, byStudentIdNumber = false) {
    if (busy || !navigator.onLine) return;
    busy = true;
    actionSelect.disabled = semesterSelect.disabled = true;
    showConnection();
    result.className = "scan-result";
    result.textContent = "Saving attendance…";
    try {
      const action = actionSelect.value;
      const data = await request("/api/attendance/scan", {
        method: "POST",
        body: {
          ...(byStudentIdNumber ? { studentIdNumber: code } : { qrToken: code }),
          action,
          semester: Number(semesterSelect.value)
        }
      });
      if (!cameraPanel.isConnected) return;
      if (data.date !== scanDate) {
        scanDate = data.date;
        state.today = data.date;
        document.getElementById("scanner-session-date").textContent =
          `Attendance recorded for ${displayDate(scanDate)}.`;
      }
      if (isStudentScanner) lastScannedStudentId = Number(data.studentId);
      result.className = "scan-result good";
      const studentName = document.createElement("strong");
      studentName.textContent = `${data.student} · ${data.action} at ${displayTime(data.time)}`;
      result.replaceChildren(studentName, `${data.studentNumber} · ${data.program} · ${semesterLabel(data.semester)} · ${data.status}`);
      manualId.value = "";
      try {
        await refreshAttendees();
        if (cameraPanel.isConnected) main.querySelector("#scanner-attendee-error").textContent = "";
      } catch (error) {
        if (!cameraPanel.isConnected) return;
        main.querySelector("#scan-total").textContent = "Count unavailable";
        main.querySelector("#scanner-attendee-count").textContent = "Count unavailable";
        main.querySelector("#scanner-attendee-error").textContent = `Attendance was recorded, but the list could not be refreshed: ${errorText(error)}`;
      }
    } catch (error) {
      result.className = "scan-result bad";
      result.textContent = error.status ? errorText(error) : "Save unconfirmed. Check the roster before scanning again.";
    } finally {
      busy = false;
      actionSelect.disabled = semesterSelect.disabled = false;
      showConnection();
    }
  }
  manual.addEventListener("click", () => {
    const studentIdNumber = manualId.value.trim();
    if (studentIdNumber) submitScan(studentIdNumber, true);
    else {
      result.className = "scan-result bad";
      result.textContent = "Enter the student's email, username, or school ID number.";
    }
  });
  document.getElementById("scanner-attendee-list").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-scanner-request-void]");
    if (!button) return;
    if (!window.confirm(`Submit a void request for ${button.dataset.studentName}'s attendance? It will remain active until staff reviews it.`)) return;
    button.disabled = true;
    try {
      await request(`/api/attendance/${button.dataset.studentId}/void-request`, {
        method: "POST",
        body: { date: button.dataset.sessionDate }
      });
      button.closest("td").innerHTML = `<span class="badge not-yet">Pending staff review</span>`;
      document.getElementById("scanner-attendee-message").textContent =
        `Request submitted for ${button.dataset.studentName}. The attendance remains active until staff reviews it.`;
    } catch (error) {
      document.getElementById("scanner-attendee-error").textContent = errorText(error);
      button.disabled = false;
    }
  });
  const flip = document.getElementById("flip-camera");
  const switchCamera = document.getElementById("switch-camera");
  const scannerBox = cameraPanel.querySelector(".scanner-box");
  const frame = scannerBox.querySelector(".camera-frame");
  // The decoder keeps its original pixel coordinates. Scale the picture and
  // guide together when the phone rotates or the sidebar changes width.
  function fitCameraFrame(width, height) {
    state.scannerResize?.disconnect();
    const fit = () => {
      const scale = Math.min(scannerBox.clientWidth / width, scannerBox.clientHeight / height);
      frame.style.transform = `translate(-50%, -50%) scale(${scale})`;
    };
    frame.style.width = `${width}px`;
    frame.style.height = `${height}px`;
    fit();
    if (typeof ResizeObserver !== "undefined") {
      state.scannerResize = new ResizeObserver(fit);
      state.scannerResize.observe(scannerBox);
    }
  }
  function resetCameraFrame() {
    state.scannerResize?.disconnect();
    state.scannerResize = null;
    frame.removeAttribute("style");
  }
  let activeCamera = null;
  let cameraList = [];
  // Front cameras and laptop webcams are shown mirrored, like a selfie view; back cameras are shown as they are.
  // "Flip view" lets the user change this, and the choice is remembered for that camera.
  const mirrorKey = (camera) => `nstp-scanner-mirror:${camera.id || camera.label}`;
  function cameraFacesUser(camera) {
    const track = document.querySelector("#qr-reader video")?.srcObject?.getVideoTracks?.()[0];
    const facing = track?.getSettings?.().facingMode;
    if (facing) return facing === "user";
    return !/back|rear|environment/i.test(camera.label || "");
  }
  function applyCameraMirror(camera) {
    let saved = null;
    try { saved = localStorage.getItem(mirrorKey(camera)); } catch {}
    const mirrored = saved ? saved === "on" : cameraFacesUser(camera);
    scannerBox.classList.toggle("is-mirrored", mirrored);
    flip.setAttribute("aria-pressed", String(mirrored));
  }
  flip.addEventListener("click", () => {
    if (!activeCamera) return;
    const mirrored = !scannerBox.classList.contains("is-mirrored");
    scannerBox.classList.toggle("is-mirrored", mirrored);
    flip.setAttribute("aria-pressed", String(mirrored));
    try { localStorage.setItem(mirrorKey(activeCamera), mirrored ? "on" : "off"); } catch {}
  });
  switchCamera.addEventListener("click", async () => {
    if (cameraList.length < 2 || !activeCamera) return;
    const next = cameraList[(cameraList.findIndex((camera) => camera.id === activeCamera.id) + 1) % cameraList.length];
    switchCamera.disabled = true;
    try {
      if (state.scanner?.isScanning) await state.scanner.stop();
    } catch {}
    state.scannerCameraId = next.id;
    start.disabled = false;
    start.click();
  });
  start.addEventListener("click", async () => {
    if (state.scanner?.isScanning) return;
    start.disabled = true;
    resetCameraFrame();
    start.textContent = "Starting camera…";
    result.className = "scan-result";
    try {
      result.textContent = "Loading camera tools…";
      await loadScannerLibrary();
      if (!start.isConnected) return;
      if (!state.scanner) {
        state.scanner = new Html5Qrcode("qr-reader", {
          experimentalFeatures: { useBarCodeDetectorIfSupported: true },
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
      result.textContent = "Requesting camera access…";
      const cameras = await Html5Qrcode.getCameras();
      if (!cameras.length) throw new Error("No camera was found. Connect a camera or use manual code entry.");
      cameraList = cameras;
      const camera = cameras.find(({ id }) => id === state.scannerCameraId)
        || cameras.find(({ label }) => /back|rear|environment/i.test(label)) || cameras[0];
      await state.scanner.start(
        camera.id,
        {
          fps: 10,
          // Wider than tall: school ID barcodes are long and thin; QR codes still fit the height.
          qrbox: (width, height) => {
            const boxHeight = Math.max(50, Math.floor(Math.min(width, height) * 0.66));
            const boxWidth = Math.max(boxHeight, Math.floor(width * 0.88));
            fitCameraFrame(width, height);
            const target = frame.querySelector("#scan-target");
            target.style.setProperty("--qr-target-size", `${boxWidth}px`);
            target.style.setProperty("--qr-target-height", `${boxHeight}px`);
            return { width: boxWidth, height: boxHeight };
          }
        },
        handleDecodedCode
      );
      start.textContent = "Camera running";
      stop.disabled = false;
      activeCamera = camera;
      state.scannerCameraId = camera.id;
      applyCameraMirror(camera);
      flip.disabled = false;
      switchCamera.classList.toggle("hidden", cameras.length < 2);
      switchCamera.disabled = cameras.length < 2;
      result.className = "scan-result";
      result.textContent = "Camera is ready. Hold a student QR code or barcode in view.";
      requestAnimationFrame(() => centerInViewport(cameraPanel, { always: true }));
    } catch (error) {
      start.disabled = false;
      start.textContent = "Start camera";
      result.className = "scan-result bad";
      resetCameraFrame();
      result.textContent = cameraErrorText(error);
      requestAnimationFrame(() => centerInViewport(cameraPanel));
    }
  });
  stop.addEventListener("click", async () => {
    try {
      if (state.scanner?.isScanning) await state.scanner.stop();
      start.disabled = false;
      start.textContent = "Start camera";
      stop.disabled = true;
      flip.disabled = true;
      switchCamera.disabled = true;
      activeCamera = null;
      result.className = "scan-result";
      resetCameraFrame();
      result.textContent = "Camera stopped.";
    } catch (error) {
      result.className = "scan-result bad";
      result.textContent = `Unable to stop camera: ${errorText(error)}`;
    }
  });
}

// Scrolls so an element sits in the middle of the visible area, between the sticky top bar and the phone bottom bar.
// Without `always`, it only scrolls when part of the element is hidden.
function centerInViewport(element, { always = false } = {}) {
  if (!element || !element.isConnected) return;
  const topbar = document.querySelector(".topbar");
  const bottomNav = document.querySelector(".bottom-nav");
  const visibleHeight = (node) => {
    if (!node) return 0;
    const style = getComputedStyle(node);
    if (style.display === "none" || !["sticky", "fixed"].includes(style.position)) return 0;
    return node.getBoundingClientRect().height;
  };
  const top = visibleHeight(topbar);
  const bottom = visibleHeight(bottomNav);
  const available = window.innerHeight - top - bottom;
  const rect = element.getBoundingClientRect();
  const hidden = rect.top < top || rect.bottom > window.innerHeight - bottom;
  if (!hidden && !always) return;
  const offset = rect.height < available ? (available - rect.height) / 2 : 8;
  const target = Math.max(0, window.scrollY + rect.top - top - offset);
  if (Math.abs(target - window.scrollY) < 4) return;
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: target, behavior: smooth ? "smooth" : "auto" });
}

// Admin: every section's student scanner, with the facilitator who granted it, and a Remove button.
async function renderAdminScannerAccess(main, loaded = null) {
  const data = loaded || await request("/api/scanner-permissions/all");
  const withAccess = data.sections.filter((section) => section.permission);
  const query = (state.scannerAccessQuery || "").toLowerCase();
  const onlyAssigned = Boolean(state.scannerAccessOnlyAssigned);
  const shown = data.sections.filter((section) => (!onlyAssigned || section.permission)
    && (!query || `${section.name} ${section.facilitators.join(" ")} ${section.permission?.name || ""} ${section.permission?.email || ""}`.toLowerCase().includes(query)));
  main.innerHTML = `${heading("Scanner permissions", "See which student can scan attendance in each section, and remove that access when needed.", "Management")}
    <section class="panel">
      <div class="panel-head"><div><h2>Student scanners by section</h2><p>${withAccess.length} of ${data.sections.length} section${data.sections.length === 1 ? " has" : "s have"} a student scanner. Facilitators grant access from their own Scanner access page; each section can have one student scanner at a time.</p></div>
        <span class="badge ${withAccess.length ? "submitted" : ""}">${withAccess.length} assigned</span></div>
      <div class="toolbar scanner-access-toolbar">
        <label class="search-field"><span class="sr-only">Search</span><input type="search" id="scanner-access-search" placeholder="Search sections or names" value="${escapeHtml(state.scannerAccessQuery || "")}"></label>
        <label class="check-inline"><input type="checkbox" id="scanner-access-only" ${onlyAssigned ? "checked" : ""}> Only sections with a student scanner</label>
      </div>
      ${shown.length ? `<div class="table-wrap"><table class="scanner-access-table"><thead><tr><th>Section</th><th>Facilitator</th><th>Student scanner</th><th>Granted</th><th>Action</th></tr></thead><tbody>${shown.map((section) => `<tr>
        <td data-label="Section"><div class="person">${escapeHtml(section.name)}</div><div class="cell-sub">${section.students} student${section.students === 1 ? "" : "s"}</div></td>
        <td data-label="Facilitator">${section.facilitators.length ? (section.staff || section.facilitators.map((name) => ({ name }))).map((person) => `${escapeHtml(person.name)} <span class="subtle">· ${staffLabel(person.slot)}</span>`).join("<br>") : `<span class="subtle">No facilitator</span>`}</td>
        <td data-label="Student scanner">${section.permission
          ? `<div class="person">${escapeHtml(section.permission.name)}</div><div class="cell-sub">${escapeHtml(section.permission.email)}${section.permission.studentNumber ? ` · ID ${escapeHtml(section.permission.studentNumber)}` : ""}</div>`
          : `<span class="badge not-yet">Not assigned</span>`}</td>
        <td data-label="Granted">${section.permission ? `${escapeHtml(displayTimestamp(section.permission.grantedAt))}${section.permission.grantedBy ? `<div class="cell-sub">by ${escapeHtml(section.permission.grantedBy)}</div>` : ""}` : "—"}</td>
        <td data-label="Action">${section.permission ? `<button class="btn btn-danger btn-small" type="button" data-remove-scanner="${section.id}">Remove</button>` : "—"}</td></tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">${data.sections.length ? "No sections match the search." : "No sections yet."}</div>`}
    </section>`;
  const search = document.getElementById("scanner-access-search");
  search.addEventListener("input", () => {
    state.scannerAccessQuery = search.value;
    const position = search.selectionStart;
    renderAdminScannerAccess(main, data).then(() => {
      const again = document.getElementById("scanner-access-search");
      again?.focus();
      again?.setSelectionRange(position, position);
    });
  });
  document.getElementById("scanner-access-only").addEventListener("change", (event) => {
    state.scannerAccessOnlyAssigned = event.target.checked;
    renderAdminScannerAccess(main, data);
  });
  main.querySelectorAll("[data-remove-scanner]").forEach((button) => button.addEventListener("click", () => {
    const section = data.sections.find((item) => String(item.id) === button.dataset.removeScanner);
    confirmAction({
      title: "Remove scanner access?",
      message: `<strong>${escapeHtml(section.permission.name)}</strong> will no longer be able to scan attendance for <strong>${escapeHtml(section.name)}</strong>. The section's facilitator can grant access again later.`,
      confirmLabel: "Remove access",
      onConfirm: async () => {
        const result = await request(`/api/scanner-permissions/${encodeURIComponent(section.id)}`, { method: "DELETE" });
        showToast(`Scanner access removed from ${result.student} (${result.section}).`);
        await renderAdminScannerAccess(main);
      }
    });
  }));
}

async function renderScannerPermissions(main) {
  if (state.user.role === "admin") return renderAdminScannerAccess(main);
  const data = await request("/api/scanner-permissions");
  main.innerHTML = `${heading("Scanner permissions", "Authorize one student from your section to scan classmates' QR codes and barcodes.")}
    <section class="panel">
      ${!data.section
        ? `<div class="empty">Your facilitator account is not assigned to a section yet. Ask an admin to assign your section from the People page.</div>`
        : `<div class="panel-head"><div><h2>${escapeHtml(data.section.name)}</h2><p>One student can hold scanner permission for this section at a time. Permission stays active until revoked.</p></div></div>
          ${data.permission
            ? `<div class="permission-summary"><div><span class="badge submitted">Scanner authorized</span><div class="person" style="margin-top:9px">${escapeHtml(data.permission.full_name)}</div><div class="cell-sub">Email / username: ${escapeHtml(data.permission.username)} · granted ${escapeHtml(displayDate(data.permission.granted_at.slice(0, 10)))}</div></div><button class="btn btn-danger btn-small" id="revoke-scanner">Revoke access</button></div>`
            : data.students.length
              ? `<form id="grant-scanner-form"><div class="field"><label for="scanner-student">Choose one student in your section</label><select id="scanner-student" name="studentId" required>${data.students.map((student) => `<option value="${student.id}">${escapeHtml(student.full_name)} — ${escapeHtml(student.username)}</option>`).join("")}</select></div><button class="btn btn-primary" type="submit">Grant scanner permission</button></form>`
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
    if (!window.confirm(`Revoke attendance scanner permission from ${data.permission.full_name}? They will no longer be able to scan attendance for this section.`)) return;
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
  const headingText = admin ? "User management" : "My section";
  const description = admin
    ? "Manage accounts, passwords and student attendance codes."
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
          <label class="field">Password<input name="password" type="password" required minlength="10" maxlength="200" placeholder="At least 10 characters" autocomplete="new-password"></label>
          <label class="field">Email<input name="email" type="email" required maxlength="254" autocomplete="email"></label>
        </div>
        <div class="field-row">
          <label class="field">Role<select name="role" id="account-role"><option value="student">Student</option><option value="facilitator">Facilitator</option><option value="admin">Admin</option></select></label>
          <label class="field" id="account-program-field">Program<select name="program" id="account-program">${programOptions()}</select></label>
        </div>
        <div class="field-row" id="account-category-row">
          <label class="field">Category (optional)<select name="category">${categoryOptions()}</select></label>
          <p class="subtle category-hint">Catechism is under LTS; Socio-cultural and Working student are under CWTS; Sports is under CWTS or ROTC.</p>
        </div>
        <div class="field-row">
        <div class="field" id="account-section-field"><label for="account-section">Section</label><select name="sectionId" id="account-section" required><option value="" hidden disabled data-assign-later>Assign later in Sections</option>${sections.length ? sections.map((section) => `<option value="${section.id}">${escapeHtml(section.name)}</option>`).join("") : '<option value="">Create a section first</option>'}</select></div>
          <label class="field" id="account-student-number-field">School ID number (optional)<input name="studentNumber" maxlength="30" autocomplete="off" placeholder="Number under the ID card barcode"></label>
        </div>
        <div class="field-row" id="account-course-row">
          <label class="field">Course (optional)<input name="course" maxlength="30" autocomplete="off" placeholder="e.g. BSN, BSCE"></label>
          <label class="field">Year level (optional)<select name="yearLevel"><option value="">Not set</option>${[1, 2, 3, 4, 5, 6].map((year) => `<option value="${year}">Year ${year}</option>`).join("")}</select></label>
        </div>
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
          <label class="field">Email<input name="email" type="email" required maxlength="254" autocomplete="email"></label>
          <label class="field">Password<input name="password" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></label>
        </div>
        <div class="field-row">
          <div class="field"><label for="account-program">Program</label><select name="program" id="account-program">${programOptions()}</select></div>
          <label class="field">School ID number (optional)<input name="studentNumber" maxlength="30" autocomplete="off" placeholder="Number under the ID card barcode"></label>
        </div>
        <div class="field-row">
          <label class="field">Course (optional)<input name="course" maxlength="30" autocomplete="off" placeholder="e.g. BSN, BSCE"></label>
          <label class="field">Year level (optional)<select name="yearLevel"><option value="">Not set</option>${[1, 2, 3, 4, 5, 6].map((year) => `<option value="${year}">Year ${year}</option>`).join("")}</select></label>
        </div>
        <div class="field-row">
          <label class="field">Category (optional)<select name="category">${categoryOptions()}</select></label>
          <p class="subtle category-hint">Catechism is under LTS; Socio-cultural and Working student are under CWTS; Sports is under CWTS or ROTC.</p>
        </div>
        <p class="subtle">Use the student's email to sign in. The password is managed by this app. New students will be assigned to ${escapeHtml(state.user.sectionName)}.</p>
        <div id="user-error" class="form-error"></div><button class="btn btn-primary" id="create-user-button" type="submit">Create student</button>
      </form>`;
  const accountRows = users.map((user) => `<tr data-user-id="${escapeHtml(user.id)}" data-account-role="${escapeHtml(user.role)}" data-search="${escapeHtml(`${user.full_name} ${user.username} ${user.student_number || ""} ${user.section_name || ""} ${user.program || ""} ${user.category || ""}`.toLowerCase())}">
    <td><div class="directory-person"><strong>${escapeHtml(user.full_name)}</strong><span>${escapeHtml(user.username)}</span></div></td>
    <td>${admin ? `<span class="badge">${escapeHtml(user.role)}</span>` : ""}${user.role === "student" ? `<span class="directory-sub">${escapeHtml(user.program || "CWTS")}${user.category ? ` · ${escapeHtml(user.category)}` : ""}</span>` : ""}</td>
    <td>${escapeHtml(user.section_name || "—")}${user.role === "facilitator" && user.section_id ? `<span class="directory-sub">${staffLabel(user.facilitator_slot)}</span>` : ""}</td>
    ${canViewCodes ? `<td>${user.role === "student" ? `${user.student_number ? `<span class="school-id is-locked" title="Saved school ID numbers cannot be edited or removed">${icons.lock}${escapeHtml(user.student_number)}</span>` : `<span class="school-id">Not set</span> <button class="btn btn-secondary btn-small" data-student-number="${user.id}" data-student-name="${escapeHtml(user.full_name)}">Add</button>`}` : "—"}</td>` : ""}
    <td>${user.role === "student" ? `<span class="badge ${user.canScan ? "submitted" : ""}">${user.canScan ? "Authorized" : "Viewer"}</span>` : "—"}</td>
    <td><details class="directory-actions"><summary aria-label="Actions for ${escapeHtml(user.full_name)}">Actions</summary><div class="directory-buttons">
    ${admin ? `<div class="row-actions"><button class="btn btn-secondary btn-small" type="button" data-edit-user="${user.id}">Edit</button><button class="btn btn-secondary btn-small" type="button" data-reset-password="${user.id}">Password</button>${user.id === state.user.id ? "" : `<button class="btn btn-danger btn-small" type="button" data-delete-user="${user.id}">Delete</button>`}</div>` : ""}
    ${canViewCodes && user.role === "student" ? `<button class="btn btn-secondary btn-small" data-code-user="${user.id}" data-code-name="${escapeHtml(user.full_name)}" data-code-username="${escapeHtml(user.username)}">View codes</button>` : ""}
    ${user.role === "student" ? `<button class="btn btn-secondary btn-small" data-student-report="${user.id}">View report</button>` : ""}
    </div></details></td>
  </tr>`).join("");
  const unassignedRows = unassignedStudents.map((student) => `<tr>
    <td class="person">${escapeHtml(student.full_name)}</td>
    <td>${escapeHtml(student.username)}</td>
    <td><button class="btn btn-primary btn-small" data-assign-student="${Number(student.id)}" aria-label="Assign ${escapeHtml(student.full_name)} to my section">Assign to my section</button></td>
  </tr>`).join("");
  const facilitatorRows = facilitators.map((facilitator) => `<tr>
    <td><span class="person">${escapeHtml(facilitator.full_name)}</span></td>
    <td>${escapeHtml(facilitator.username)}</td>
    <td>${escapeHtml(facilitator.section_name || "No section assigned")}${facilitator.section_id ? ` · ${staffLabel(facilitator.facilitator_slot)}` : ""}</td>
  </tr>`).join("");
  const facilitatorPanel = admin ? `<section class="panel"><div class="panel-head"><div><h2>Facilitators and sections</h2><p>Assign, move, or unassign facilitators on the Sections page.</p></div><span class="badge">${facilitators.length} facilitator${facilitators.length === 1 ? "" : "s"}</span></div>
      ${facilitators.length ? `<div class="table-wrap"><table><thead><tr><th>Facilitator</th><th>Username</th><th>Assigned section</th></tr></thead><tbody>${facilitatorRows}</tbody></table></div>` : `<div class="empty">No facilitator accounts yet. Create a facilitator account above.</div>`}
    </section>` : "";
  const unassignedPanel = !admin ? `<section class="panel">
      <div class="panel-head"><div><h2>Unassigned students</h2><p>Assign legacy unassigned student accounts to ${escapeHtml(state.user.sectionName || "your section")}.</p></div><span class="badge">${unassignedStudents.length} waiting</span></div>
      ${!sectionAssigned
        ? `<div class="empty">Ask an admin to assign your facilitator account to a section before assigning students.</div>`
        : unassignedStudents.length
          ? `<div class="table-wrap"><table><thead><tr><th>Student</th><th>Email / username</th><th>Action</th></tr></thead><tbody>${unassignedRows}</tbody></table></div>`
          : `<div class="empty">No unassigned student accounts are waiting for section assignment.</div>`}
      <div id="unassigned-students-error" class="form-error" role="alert"></div>
    </section>` : "";
  const headers = `<th>Name &amp; email</th><th>${admin ? "Role / program" : "Program"}</th><th>Section</th>${canViewCodes ? "<th>School ID</th>" : ""}<th>Scanner</th><th>Manage</th>`;
  main.innerHTML = `${heading(headingText, description)}
    <div class="panel-actions account-file-actions">${users.length ? `<button class="btn btn-secondary btn-small accounts-export" type="button" id="accounts-export" title="Download the accounts shown in the list below as an Excel file">${icons.download}<span>Export ${admin ? "accounts" : "students"}</span></button>` : ""}${admin ? `<button class="btn btn-secondary btn-small" type="button" id="download-import-template" title="Excel file to fill in with students, then bring back with Import students">${icons.download}<span>Download template</span></button>` : ""}${admin ? `<button class="btn btn-secondary btn-small" type="button" id="import-students">${icons.upload}<span>Import students</span></button>` : ""}
      ${admin || sectionAssigned ? `<button type="button" class="btn btn-primary" id="add-account">+ Add ${admin ? "account" : "student"}</button>` : ""}
    </div>
    <dialog class="account-dialog" aria-labelledby="account-title">
      <div class="panel-head"><h2 id="account-title">${admin ? "Add an account" : "Add a student"}</h2>
        <button type="button" aria-label="Close account form" class="btn btn-secondary" data-close-account>${icons.close}</button></div>
      ${accountForm}
    </dialog>
    <section class="panel"><div class="panel-head accounts-panel-head"><div><h2>${admin ? "Accounts" : `Students in ${state.user.sectionName || "your section"}`}</h2><p id="accounts-count">${users.length} ${admin ? "total account" : "student account"}${users.length === 1 ? "" : "s"}</p></div>
      <div class="accounts-tools"><label class="accounts-role-filter" for="accounts-search">Search<input id="accounts-search" type="search" placeholder="Name, email, or school ID" autocomplete="off"></label>${admin ? `<label class="accounts-role-filter" for="accounts-role-filter">Filter by role<select id="accounts-role-filter"><option value="all">All accounts</option><option value="student">Students</option><option value="admin">Admins</option><option value="facilitator">Facilitators</option></select></label>` : ""}</div>
    </div>
      ${users.length ? `<div class="table-wrap" id="accounts-table-wrap"><table><thead><tr>${headers}</tr></thead><tbody id="accounts-table-body">${accountRows}</tbody></table></div><div id="accounts-filter-empty" class="empty hidden" role="status"></div>
      <nav class="account-pages" aria-label="Account pages">
        <label>Rows per page <select class="pill-select" id="page-size"><option>10</option><option>25</option><option>50</option><option>100</option></select></label>
        <span id="page-range" role="status"></span>
        <div><button type="button" class="btn btn-secondary btn-small" id="prev-page">Previous</button>
        <button type="button" class="btn btn-secondary btn-small" id="next-page">Next</button></div>
      </nav>` : `<div class="empty">${admin ? "No accounts have been created." : "No students have been added to your section yet."}</div>`}
    </section>
    ${facilitatorPanel}
    ${unassignedPanel}`;
  const dialog = main.querySelector(".account-dialog");
  const addAccount = main.querySelector("#add-account");
  addAccount?.addEventListener("click", () => dialog.showModal());
  dialog.querySelector("[data-close-account]").addEventListener("click", () => dialog.close());
  dialog.querySelector("input")?.setAttribute("autofocus", "");
  dialog.addEventListener("close", () => {
    const form = dialog.querySelector("form");
    if (!form) return;
    form.reset();
    form.elements.role?.dispatchEvent(new Event("change"));
    form.elements.program?.dispatchEvent(new Event("change"));
    form.querySelector("#user-error").textContent = "";
    dialog.querySelector("[data-close-account]").disabled = false;
    form.querySelector('[type="submit"]').disabled = false;
  });
  const role = document.getElementById("account-role");
  if (role) {
    const sectionField = document.getElementById("account-section-field");
    const sectionSelect = document.getElementById("account-section");
    const programField = document.getElementById("account-program-field");
    const createUserButton = document.getElementById("create-user-button");
    const updateAccountFields = () => {
      sectionField.classList.toggle("hidden", role.value === "admin");
      sectionSelect.required = role.value === "student";
      const later = sectionSelect.querySelector("[data-assign-later]");
      later.hidden = later.disabled = role.value !== "facilitator";
      for (const option of sectionSelect.options) {
        if (option.value) option.disabled = role.value === "facilitator" && facilitators.some((person) => person.section_id === Number(option.value));
      }
      if (role.value === "facilitator") sectionSelect.selectedIndex = 0;
      else if (!sectionSelect.value) sectionSelect.selectedIndex = 1;
      programField.classList.toggle("hidden", role.value !== "student");
      document.getElementById("account-student-number-field").classList.toggle("hidden", role.value !== "student");
      document.getElementById("account-course-row").classList.toggle("hidden", role.value !== "student");
      document.getElementById("account-category-row").classList.toggle("hidden", role.value !== "student");
      createUserButton.textContent = role.value === "student" ? "Create student" : "Create account";
    };
    role.addEventListener("change", () => {
      updateAccountFields();
    });
    updateAccountFields();
  }
  dialog.addEventListener("cancel", (event) => {
    if (dialog.querySelector('[type="submit"]:disabled')) event.preventDefault();
  });
  const accountBody = main.querySelector("#accounts-table-body");
  const rows = [...(accountBody?.rows || [])];
  const pageSize = main.querySelector("#page-size");
  let matchingRows = rows;
  let page = 1;
  const showPage = (next) => {
    if (!accountBody) return;
    const size = Number(pageSize.value);
    const pages = Math.max(1, Math.ceil(matchingRows.length / size));
    page = Math.max(1, Math.min(next, pages));
    const start = (page - 1) * size;
    const visible = matchingRows.slice(start, start + size);
    accountBody.replaceChildren(...visible);
    main.querySelector(".account-pages").classList.toggle("hidden", !visible.length);
    main.querySelector("#page-range").textContent = `${start + 1}–${start + visible.length} of ${matchingRows.length} · Page ${page} of ${pages}`;
    main.querySelector("#prev-page").disabled = page === 1;
    main.querySelector("#next-page").disabled = page === pages;
  };
  pageSize?.addEventListener("change", () => showPage(1));
  main.querySelector("#prev-page")?.addEventListener("click", () => showPage(page - 1));
  main.querySelector("#next-page")?.addEventListener("click", () => showPage(page + 1));
  const applyAccountFilters = () => {
    const role = document.getElementById("accounts-role-filter")?.value || "all";
    const query = document.getElementById("accounts-search")?.value.trim().toLowerCase() || "";
    matchingRows = rows.filter((row) => (role === "all" || row.dataset.accountRole === role) &&
      (!query || row.dataset.search.includes(query)));
    const visibleCount = matchingRows.length;
    showPage(1);
    const table = document.getElementById("accounts-table-wrap");
    const empty = document.getElementById("accounts-filter-empty");
    if (!table) return;
    const noun = admin ? (role === "all" ? "account" : `${role} account`) : "student account";
    table.classList.toggle("hidden", visibleCount === 0);
    empty.classList.toggle("hidden", visibleCount !== 0);
    empty.textContent = query ? "No accounts match your search." : `No ${noun}s found.`;
    document.getElementById("accounts-count").textContent = `${visibleCount} ${role === "all" && admin ? "total account" : noun}${visibleCount === 1 ? "" : "s"}`;
  };
  // Exports the accounts the list is showing (role filter and search applied) as an Excel file.
  document.getElementById("accounts-export")?.addEventListener("click", (event) => {
    const button = event.currentTarget;
    const shown = new Set(matchingRows.map((row) => row.dataset.userId));
    const list = users.filter((user) => shown.has(String(user.id)));
    if (!list.length) {
      showToast("No accounts match these choices.", "bad");
      return;
    }
    const roleChoice = document.getElementById("accounts-role-filter")?.value || "all";
    const query = document.getElementById("accounts-search")?.value.trim() || "";
    const date = state.today || new Date().toISOString().slice(0, 10);
    const scope = admin
      ? (roleChoice === "all" ? "All accounts" : `${roleChoice[0].toUpperCase()}${roleChoice.slice(1)}s`)
      : `Students in ${state.user.sectionName || "your section"}`;
    const where = [scope, query ? `search "${query}"` : ""].filter(Boolean).join(" · ");
    const slug = (text) => text && text.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
    const parts = [admin ? "accounts" : "section-students", admin && roleChoice !== "all" ? `${roleChoice}s` : "", admin ? "" : slug(state.user.sectionName || ""), query ? "search" : "", date].filter(Boolean);
    downloadBlob(`${parts.join("-")}.xlsx`, buildWorkbook([accountListSheet({ users: list, where, date, admin })]));
    showToast(`Export ready: ${list.length} account${list.length === 1 ? "" : "s"}.`);
    button.blur();
  });
  document.getElementById("accounts-role-filter")?.addEventListener("change", applyAccountFilters);
  document.getElementById("accounts-search")?.addEventListener("input", applyAccountFilters);
  document.querySelectorAll("[data-assign-student]").forEach((button) => button.addEventListener("click", async () => {
    button.disabled = true;
    const error = document.getElementById("unassigned-students-error");
    error.textContent = "";
    try {
      await request(`/api/unassigned-students/${encodeURIComponent(button.dataset.assignStudent)}/section`, {
        method: "PATCH",
        body: {}
      });
      await renderRoster(main);
    } catch (failure) {
      error.textContent = errorText(failure);
      button.disabled = false;
    }
  }));
  const userForm = document.getElementById("user-form");
  if (userForm) linkCategoryToProgram(userForm);
  document.getElementById("user-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const error = document.getElementById("user-error");
    error.textContent = "";
    dialog.querySelector("[data-close-account]").disabled = true;
    try {
      const submit = userForm.querySelector('[type="submit"]');
      submit.disabled = true;
      await request("/api/users", { method: "POST", body: values });
      dialog.close();
      showToast("Account created.");
    } catch (failure) {
      error.textContent = errorText(failure);
      dialog.querySelector("[data-close-account]").disabled = false;
      userForm.querySelector('[type="submit"]').disabled = false;
      return;
    }
    if (main.isConnected) {
      try {
        await renderRoster(main);
        main.querySelector("#accounts-search")?.focus();
      } catch { showToast("Account created. Reload the list to see it.", "bad"); }
    }
  });
  bindStudentReportLinks(main);
  if (admin) bindUserManagement(main, users, sections, () => renderRoster(main));
  document.getElementById("import-students")?.addEventListener("click", () => openStudentImport(sections, () => renderRoster(main)));
  // The student import template, also offered inside Import students.
  document.getElementById("download-import-template")?.addEventListener("click", () => {
    downloadBlob("NSTP-student-import-template.xlsx", buildImportTemplate(sections));
    showToast("Template downloaded. Fill in the Students tab, then use Import students to bring it in.");
  });
  document.querySelectorAll("[data-student-number]").forEach((button) => button.addEventListener("click", async () => {
    const value = window.prompt(`School ID number for ${button.dataset.studentName}.
This is the number under the barcode on the school ID card. Check it carefully: once saved it cannot be edited or removed.`, "");
    if (value === null || !value.trim()) return;
    button.disabled = true;
    try {
      await request(`/api/users/${encodeURIComponent(button.dataset.studentNumber)}/student-number`, { method: "PATCH", body: { studentNumber: value } });
      await renderRoster(main);
    } catch (failure) {
      window.alert(errorText(failure));
      button.disabled = false;
    }
  }));
  document.querySelectorAll("[data-code-user]").forEach((button) => button.addEventListener("click", () => {
    const userId = button.dataset.codeUser;
    const name = button.dataset.codeName;
    const studentNumber = button.dataset.codeUsername;
    // The codes window is attached to the page body so it is always centred on the screen, whatever the scroll position.
    document.querySelector(".code-modal-root")?.remove();
    const root = document.createElement("div");
    root.className = "code-modal-root";
    document.body.appendChild(root);
    const closeCodes = () => { root.remove(); document.body.classList.remove("modal-open"); document.removeEventListener("keydown", onKey); };
    const onKey = (event) => { if (event.key === "Escape") closeCodes(); };
    document.addEventListener("keydown", onKey);
    document.body.classList.add("modal-open");
    root.innerHTML = `<div class="modal-backdrop code-backdrop" id="code-backdrop" role="dialog" aria-modal="true"><div class="modal code-modal"><h2>${escapeHtml(name)}</h2><p class="subtle">Email / username: ${escapeHtml(studentNumber)} · Personal attendance codes</p><div class="code-grid"><div class="code-card"><strong>QR code</strong><img src="/api/qr/${encodeURIComponent(userId)}" alt="Attendance QR code for ${escapeHtml(name)}"><a class="btn btn-primary btn-small" href="/api/qr/${encodeURIComponent(userId)}" download="nstp-qr-${encodeURIComponent(userId)}.png">${icons.download}<span>Download QR</span></a></div><div class="code-card"><strong>Code 128 barcode</strong><img class="barcode-image" src="/api/barcode/${encodeURIComponent(userId)}" alt="Attendance Code 128 barcode for ${escapeHtml(name)}"><a class="btn btn-primary btn-small" href="/api/barcode/${encodeURIComponent(userId)}" download="nstp-barcode-${encodeURIComponent(userId)}.png">${icons.download}<span>Download barcode</span></a></div></div><div class="modal-actions"><button class="btn btn-secondary" id="close-codes">Close</button></div></div></div>`;
    document.getElementById("close-codes").addEventListener("click", closeCodes);
    document.getElementById("close-codes").focus();
    document.getElementById("code-backdrop").addEventListener("click", (event) => {
      if (event.target.id === "code-backdrop") closeCodes();
    });
  }));
  // Bind row actions once before moving rows between pages.
  applyAccountFilters();
}

// Same rules as the server: extra spaces are removed, "SECTIONA" becomes "SECTION A", and names are
// compared without spaces, punctuation, or capital letters.
function tidySectionName(value) {
  return String(value ?? "").normalize("NFKC").replace(/\s+/g, " ").trim().replace(/^(section)(?=[a-z0-9]{1,4}$)/i, "$1 ");
}

function sectionKey(value) {
  return tidySectionName(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

// A live note under a section-name box: how the name will be saved, or which section it repeats.
function sectionNameHint(value, sections, exceptId = null) {
  const name = tidySectionName(value);
  if (!name) return { text: "", bad: false };
  const clash = sections.find((section) => String(section.id) !== String(exceptId) && sectionKey(section.name) === sectionKey(name));
  if (clash) return { text: `Same as the existing section ${clash.name}.`, bad: true };
  if (name !== String(value)) return { text: `Will be saved as “${name}”.`, bad: false };
  return { text: "", bad: false };
}

function bindSectionNameHint(input, hint, sections, exceptId = null) {
  const update = () => {
    const result = sectionNameHint(input.value, sections, exceptId);
    hint.textContent = result.text;
    hint.classList.toggle("is-bad", result.bad);
  };
  input.addEventListener("input", update);
  input.addEventListener("blur", () => {
    if (input.value.trim()) input.value = tidySectionName(input.value);
    update();
  });
  update();
}

function staffLabel(slot) {
  if (slot === "substitute") return "Substitute teacher";
  if (slot === "primary") return "Primary facilitator";
  return "Facilitator";
}

function editSectionStaff(section, facilitators, refresh) {
  const current = facilitators.filter((person) => person.section_id === section.id).sort((a, b) => a.id - b.id);
  const nameCounts = new Map();
  for (const person of facilitators) nameCounts.set(person.full_name, (nameCounts.get(person.full_name) || 0) + 1);
  const options = (slot) => facilitators.map((person) => {
    const selected = person.section_id === section.id && person.facilitator_slot === slot;
    const source = person.section_id && person.section_id !== section.id ? ` · ${person.section_name}` : "";
    const account = nameCounts.get(person.full_name) > 1 ? ` (${person.username})` : "";
    return `<option value="${person.id}" ${selected ? "selected" : ""}>${escapeHtml(person.full_name + account + source)}</option>`;
  }).join("");
  openFormModal({
    title: `Facilitators · ${section.name}`,
    description: "Choose one primary facilitator. The optional substitute has the same section access until removed.",
    fields: `<label class="field">Primary facilitator<select name="primaryId">
        <option value="">Unassigned</option>${options("primary")}</select></label>
      <label class="field">Substitute teacher (optional)<select name="substituteId">
        <option value="">No substitute</option>${options("substitute")}</select></label>
      <button type="button" class="link-button" data-swap-staff>Swap roles</button>
      <div class="staff-changes" role="status"></div>
      <label class="staff-confirm hidden"><input type="checkbox" name="confirmMove"> Confirm these access changes</label>`,
    submitLabel: "Save assignments",
    onOpen(form) {
      const { primaryId, substituteId, confirmMove } = form.elements;
      const swap = form.querySelector("[data-swap-staff]");
      function update() {
        if (!primaryId.value || primaryId.value === substituteId.value) substituteId.value = "";
        substituteId.disabled = !primaryId.value;
        for (const option of substituteId.options) option.disabled = Boolean(option.value && option.value === primaryId.value);
        swap.hidden = !substituteId.value;
        const ids = [Number(primaryId.value), Number(substituteId.value)];
        const changes = [];
        for (const person of facilitators) {
          if (!person.section_id) continue;
          if (person.section_id === section.id && !ids.includes(person.id)) changes.push(`${person.full_name} will lose access to ${section.name}.`);
          if (person.section_id !== section.id && ids.includes(person.id)) changes.push(`${person.full_name} will move from ${person.section_name} to ${section.name}.`);
        }
        if (changes.length) changes.push("Scanner permissions they granted in their previous section will be revoked.");
        form.querySelector(".staff-changes").textContent = changes.join(" ");
        confirmMove.checked = false;
        confirmMove.required = Boolean(changes.length);
        confirmMove.closest("label").classList.toggle("hidden", !changes.length);
      }
      swap.addEventListener("click", () => {
        [primaryId.value, substituteId.value] = [substituteId.value, primaryId.value];
        update();
      });
      primaryId.addEventListener("change", update);
      substituteId.addEventListener("change", update);
      update();
    },
    async onSubmit(values) {
      const primaryId = Number(values.primaryId) || null;
      const substituteId = Number(values.substituteId) || null;
      const moves = facilitators.filter((person) => [primaryId, substituteId].includes(person.id) && person.section_id && person.section_id !== section.id);
      await request(`/api/sections/${section.id}/facilitators`, { method: "PUT", body: {
        primaryId, substituteId,
        expected: current.map((person) => [person.id, person.facilitator_slot]),
        moveFrom: Object.fromEntries(moves.map((person) => [person.id, person.section_id]))
      } });
      await refresh();
      showToast(`Saved facilitators for ${section.name}.`);
    }
  });
}

async function renderSections(main) {
  const [sections, users] = await Promise.all([
    request("/api/sections"),
    request("/api/users")
  ]);
  const facilitators = users.filter((user) => user.role === "facilitator");
  const duplicateGroups = [...sections.reduce((groups, section) => groups.set(sectionKey(section.name), [...(groups.get(sectionKey(section.name)) || []), section]), new Map()).values()]
    .filter((group) => group.length > 1);
  main.innerHTML = `${heading("Sections", "Create and manage NSTP sections. You can add as many as you need.")}
    <section class="panel"><div class="panel-head"><div><h2>Create a section</h2><p>Section names must be unique. Extra spaces are removed, and names that differ only in spaces or capital letters (SECTION A, SECTIONA, Section   a) count as the same section.</p></div></div>
      <form id="section-form" class="toolbar"><input class="date-input" style="width:min(100%,320px)" name="name" maxlength="80" placeholder="e.g. NSTP 1 - Section A" required aria-describedby="section-name-hint"><button class="btn btn-primary" type="submit">Add section</button></form>
      <p id="section-name-hint" class="section-name-hint" role="status"></p>
      <div id="section-error" class="form-error"></div>
      ${duplicateGroups.length ? `<div class="section-duplicate-note" role="note"><div><strong>Duplicate sections found</strong><span>These were made before section names were checked. They differ only in spaces or capital letters, so they are the same section. Merge them to move every student, facilitator, and activity into one.</span></div>
        <ul class="section-duplicate-list">${duplicateGroups.map((group, index) => `<li><span>${group.map((section) => `<strong>${escapeHtml(section.name)}</strong> (${section.student_count} student${section.student_count === 1 ? "" : "s"})`).join(" and ")}</span><button class="btn btn-primary btn-small" type="button" data-merge-sections="${index}">Merge into one</button></li>`).join("")}</ul></div>` : ""}
    </section>
    <section class="panel"><div class="panel-head"><div><h2>All sections</h2><p>${sections.length} section${sections.length === 1 ? "" : "s"} · Each section can have one primary facilitator and one optional substitute teacher.</p></div></div>
      ${sections.length ? `<div class="section-grid">${sections.map((section) => {
    const assignedFacilitators = facilitators.filter((facilitator) => facilitator.section_id === section.id);
    const primary = assignedFacilitators.find((person) => person.facilitator_slot === "primary");
    const substitute = assignedFacilitators.find((person) => person.facilitator_slot === "substitute");
    const extras = assignedFacilitators.filter((person) => !person.facilitator_slot);
    return `<article class="section-card"><button class="section-card-summary" type="button" data-section-details="${section.id}" aria-label="View ${escapeHtml(section.name)} section details"><strong>${escapeHtml(section.name)}</strong><span>${section.student_count} student${section.student_count === 1 ? "" : "s"}</span></button>
      <div class="row-actions section-card-actions"><button class="btn btn-secondary btn-small" type="button" data-rename-section="${section.id}">Rename</button><button class="btn btn-danger btn-small" type="button" data-delete-section="${section.id}">Delete</button></div>
      <div class="section-facilitator-list">
        <strong>Primary facilitator</strong><span>${escapeHtml(primary?.full_name || "Unassigned")}</span>
        <strong>Substitute teacher</strong><span>${escapeHtml(substitute?.full_name || "None")}</span>
        ${extras.length ? `<span>Review existing access for ${extras.map((person) => escapeHtml(person.full_name)).join(", ")}.</span>` : ""}
      </div>
      ${facilitators.length ? `<button class="btn btn-secondary btn-small" type="button" data-section-facilitator="${section.id}">${primary ? "Edit" : "Assign"} facilitators</button>`
        : `<span>Create a facilitator account in User Management first.</span>`}
    </article>`;
  }).join("")}</div>` : `<div class="empty">Create your first section to start enrolling students.</div>`}
    </section>`;
  bindSectionNameHint(document.querySelector("#section-form [name=name]"), document.getElementById("section-name-hint"), sections);
  document.querySelectorAll("[data-merge-sections]").forEach((button) => button.addEventListener("click", () => {
    const group = duplicateGroups[Number(button.dataset.mergeSections)];
    // Suggest keeping the section already written the tidy way, otherwise the one with the most students.
    const suggested = group.find((section) => section.name === tidySectionName(section.name)) ||
      [...group].sort((a, b) => b.student_count - a.student_count)[0];
    openFormModal({
      title: "Merge duplicate sections",
      description: `The merged section will be named “${escapeHtml(tidySectionName(suggested.name))}”. Choose the section to keep. Students, facilitators, scanner access, and activities from the others move into it, and the others are deleted. Attendance records stay with each student.`,
      fields: `<fieldset class="merge-choices"><legend>Keep this section</legend>${group.map((section) => `<label class="merge-choice"><input type="radio" name="keepId" value="${section.id}" ${section.id === suggested.id ? "checked" : ""}><span><strong>${escapeHtml(section.name)}</strong><small>${section.student_count} student${section.student_count === 1 ? "" : "s"}${tidySectionName(section.name) !== section.name ? ` · will be renamed “${escapeHtml(tidySectionName(section.name))}”` : ""}</small></span></label>`).join("")}</fieldset>`,
      submitLabel: "Merge sections",
      async onSubmit(values) {
        const result = await request("/api/sections/merge", { method: "POST", body: { keepId: Number(values.keepId) } });
        showToast(`Merged ${result.merged.join(", ")} into ${result.name}: ${result.movedStudents} student${result.movedStudents === 1 ? "" : "s"} moved.`);
        await renderSections(main);
      }
    });
  }));
  document.getElementById("section-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = tidySectionName(new FormData(event.currentTarget).get("name"));
    try {
      const created = await request("/api/sections", { method: "POST", body: { name } });
      showToast(`Section ${created.name || name} created.`);
      await renderSections(main);
    } catch (error) {
      document.getElementById("section-error").textContent = errorText(error);
    }
  });
  main.querySelectorAll("[data-section-facilitator]").forEach((button) => button.addEventListener("click", () => {
    const section = sections.find((item) => item.id === Number(button.dataset.sectionFacilitator));
    editSectionStaff(section, facilitators, () => renderSections(main));
  }));
  document.querySelectorAll("[data-rename-section]").forEach((button) => button.addEventListener("click", () => {
    const section = sections.find((item) => String(item.id) === button.dataset.renameSection);
    if (!section) return;
    openFormModal({
      title: "Rename section",
      fields: `<div class="field"><label for="rename-section-input">Section name</label><input id="rename-section-input" name="name" required maxlength="80" value="${escapeHtml(section.name)}" aria-describedby="rename-section-hint"><p id="rename-section-hint" class="section-name-hint" role="status"></p></div>`,
      submitLabel: "Save name",
      async onSubmit(values) {
        const renamed = await request(`/api/sections/${encodeURIComponent(section.id)}`, { method: "PATCH", body: { name: tidySectionName(values.name) } });
        showToast(`Renamed to ${renamed.name || tidySectionName(values.name)}.`);
        await renderSections(main);
      }
    });
    const renameInput = document.getElementById("rename-section-input");
    if (renameInput) bindSectionNameHint(renameInput, document.getElementById("rename-section-hint"), sections, section.id);
  }));
  document.querySelectorAll("[data-delete-section]").forEach((button) => button.addEventListener("click", () => {
    const section = sections.find((item) => String(item.id) === button.dataset.deleteSection);
    if (!section) return;
    confirmAction({
      title: "Delete section?",
      message: `<strong>${escapeHtml(section.name)}</strong> will be deleted and its facilitators unassigned. A section that still has students or activities cannot be deleted.`,
      confirmLabel: "Delete section",
      async onConfirm() {
        await request(`/api/sections/${encodeURIComponent(section.id)}`, { method: "DELETE" });
        showToast(`Deleted ${section.name}.`);
        await renderSections(main);
      }
    });
  }));
  document.querySelectorAll("[data-section-details]").forEach((button) => {
    const section = sections.find((item) => String(item.id) === button.dataset.sectionDetails);
    if (!section) return;
    const assignedFacilitators = facilitators.filter((facilitator) => facilitator.section_id === section.id);
    const enrolledStudents = users.filter((user) => user.role === "student" && user.section_id === section.id);
    button.addEventListener("click", () => showSectionDetails(section, assignedFacilitators, enrolledStudents, button));
  });
}

function showSectionDetails(section, facilitators, students, trigger) {
  const facilitatorList = facilitators.length
    ? `<ul class="section-details-facilitators">${facilitators.map((facilitator) => `<li><strong>${escapeHtml(facilitator.full_name)}</strong><span>${staffLabel(facilitator.facilitator_slot)} · ${escapeHtml(facilitator.username)}</span></li>`).join("")}</ul>`
    : `<p class="section-details-empty">No facilitator is assigned to this section.</p>`;
  const studentList = students.length
    ? `<div class="table-wrap"><table><thead><tr><th>Student</th><th>Email / username</th><th>Program</th></tr></thead><tbody>${students.map((student) => `<tr><td class="person">${escapeHtml(student.full_name)}</td><td>${escapeHtml(student.username)}</td><td>${escapeHtml(programLabel(student))}</td></tr>`).join("")}</tbody></table></div>`
    : `<p class="section-details-empty">No students are enrolled in this section.</p>`;
  const root = document.createElement("div");
  root.className = "modal-backdrop section-details-backdrop";
  root.innerHTML = `<section class="modal section-details-modal" role="dialog" aria-modal="true" aria-labelledby="section-details-title">
    <div class="student-report-modal-head"><div><h2 id="section-details-title">${escapeHtml(section.name)}</h2><p class="section-details-count">${students.length} enrolled student${students.length === 1 ? "" : "s"}</p></div><button class="btn btn-secondary btn-small" type="button" data-close-section-details>Close</button></div>
    <section class="section-details-group"><h3>Facilitator${facilitators.length === 1 ? "" : "s"}</h3>${facilitatorList}</section>
    <section class="section-details-group"><h3>Enrolled students</h3>${studentList}</section>
  </section>`;
  document.body.appendChild(root);
  const close = () => {
    root.remove();
    document.removeEventListener("keydown", handleKeydown);
    if (trigger.isConnected) trigger.focus();
  };
  const handleKeydown = (event) => {
    if (event.key === "Escape") close();
  };
  root.addEventListener("click", (event) => {
    if (event.target === root || event.target.closest("[data-close-section-details]")) close();
  });
  document.addEventListener("keydown", handleKeydown);
  root.querySelector("[data-close-section-details]").focus();
}

async function renderSubmissions(main) {
  const tabLabels = submissionTabs();
  if (!tabLabels.some(([tab]) => tab === state.activeSubmissionTab)) state.activeSubmissionTab = "assignments";
  main.innerHTML = `${heading("Assignments", "Manage assignments, reflections, excuse letters, and archives.")}
    <div class="submission-tabs" role="group" aria-label="Assignment and excuse-letter views">${tabLabels.map(([tab, label]) => `<button class="btn ${tab === state.activeSubmissionTab ? "btn-primary" : "btn-secondary"} btn-small" type="button" data-submission-tab="${tab}" aria-pressed="${tab === state.activeSubmissionTab}">${label}</button>`).join("")}</div>
    <div id="submission-module-content"></div>`;
  const content = document.getElementById("submission-module-content");
  const renderTab = async (tab) => {
    state.activeSubmissionTab = tab;
    document.querySelectorAll("[data-submission-tab]").forEach((button) => {
      const active = button.dataset.submissionTab === tab;
      button.classList.toggle("btn-primary", active);
      button.classList.toggle("btn-secondary", !active);
      button.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-subtab]").forEach((button) => button.classList.toggle("active", button.dataset.subtab === tab));
    content.innerHTML = `<div class="loading">Loading…</div>`;
    try {
      await ({ index: renderAssignmentIndex, excuses: renderExcuses, archives: renderArchives }[tab] || renderAssignments)(content);
      content.classList.remove("view-enter");
      void content.offsetWidth;
      content.classList.add("view-enter");
    } catch (error) {
      content.innerHTML = `<div class="panel form-error">${escapeHtml(errorText(error))}</div>`;
    }
  };
  document.querySelectorAll("[data-submission-tab]").forEach((button) => {
    button.addEventListener("click", () => renderTab(button.dataset.submissionTab));
  });
  await renderTab(state.activeSubmissionTab);
}

async function renderAssignments(main) {
  const assignments = await request("/api/assignments");
  const admin = state.user.role === "admin";
  const facilitator = state.user.role === "facilitator";
  const staff = admin || facilitator;
  const sectionMissing = facilitator && !state.user.sectionId;
  const sectionMessage = "An admin must assign your facilitator account to a section before you can post activities.";
  const sectionForm = staff
    ? sectionMissing
      ? `<section class="panel"><p class="form-error" role="alert">${sectionMessage}</p></section>`
      : `<section class="panel"><div class="panel-head"><div><h2>${facilitator ? "Post an activity" : "Post an assignment"}</h2><p>${facilitator ? "Students in your assigned section can view this activity and submit a response." : "Students can revise until the close date; previous submissions are retained."}</p></div></div>
      <form id="assignment-form"><div class="field"><label>${facilitator ? "Activity title" : "Title"}</label><input name="title" maxlength="120" required></div><div class="field"><label>Instructions / reflection prompt</label><textarea name="instructions" maxlength="5000" required></textarea></div>
        <div class="field-row"><label class="field">Opens on (optional)<input name="openDate" type="date"></label><label class="field">Closes on (optional)<input name="dueDate" type="date"></label></div>
        <div class="field"><label>${facilitator ? "Activity" : "Assignment"} attachments (${uploadHint})</label><input name="files" type="file" multiple></div>
        <div id="assignment-error" class="form-error"></div><button class="btn btn-primary" type="submit">${facilitator ? "Post activity" : "Post assignment"}</button></form>
    </section>`
    : "";
  const emptyAssignments = facilitator
    ? "No activities or assignments are available for your section yet."
    : "No assignments have been posted yet.";
  const assignmentHeading = staff
    ? `<div class="submission-section-heading"><h2>${facilitator ? "Activities & assignments" : "Assignments & reflections"}</h2><p>${admin ? "Post prompts, track submissions, and review student responses." : "Post activities for students in your section and review their submissions."}</p></div>`
    : "";
  main.innerHTML = `${assignmentHeading}
    ${sectionForm}
    <section class="assignment-list">${assignments.length ? assignments.map((item) => renderAssignmentCard(item, staff, facilitator)).join("") : `<div class="panel empty">${emptyAssignments}</div>`}</section>`;
  if (staff) {
    document.getElementById("assignment-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      try {
        await request("/api/assignments", { method: "POST", body: values });
        await renderAssignments(main);
      } catch (error) {
        document.getElementById("assignment-error").textContent = errorText(error);
      }
    });
    bindAssignmentActions(main, assignments, () => renderAssignments(main));
  } else {
    document.querySelectorAll("[data-open-assignment]").forEach((button) => button.addEventListener("click", () => {
      const assignment = assignments.find((item) => String(item.id) === button.dataset.openAssignment);
      if (assignment) showStudentAssignment(assignment, main, button);
    }));
  }
}

// Excuse letter decisions are shown as Excused / Unexcused (stored as approved / rejected).
const excuseStatusLabels = { pending: "Pending", approved: "Excused", rejected: "Unexcused" };

function excuseDateField(date) {
  const id = date ? "edit-excuse-date" : "excuse-date";
  return `<div class="field excuse-date">
    <label for="${id}">Attendance date (Saturday)</label>
    <input id="${id}" name="sessionDate" type="date" aria-describedby="${id}-status" value="${escapeHtml(date || saturdayOnOrBefore(state.today))}" max="${escapeHtml(state.today)}" required>
  </div>
  <div id="${id}-status" class="session-day" role="status" aria-live="polite"></div>`;
}

function bindExcuseDate(form) {
  const input = form.elements.sessionDate;
  const box = form.querySelector(".session-day");
  const submit = form.querySelector('button[type="submit"]');
  // Never silently move an excuse letter to a different date, including older weekday letters.
  makeSaturdayOnly(input, { snap: false });
  let revision = 0;
  function show(title, detail, available = false) {
    submit.disabled = !available;
    input.setCustomValidity(available ? "" : title);
    box.className = `session-day ${available ? "is-session" : "is-off"}`;
    box.innerHTML = `<div class="session-day-text"><span class="session-day-dot" aria-hidden="true"></span>
      <div><strong>${escapeHtml(title)}</strong><span>${escapeHtml(detail)}</span></div></div>`;
  }
  async function checkDate() {
    const current = ++revision;
    const date = input.value;
    if (!isSaturday(date) || date > input.max || date < input.min) {
      show("Choose a Saturday session", "Select a Saturday on or before today.");
      return;
    }
    show("Checking session…", longDate(date));
    try {
      const { day, today } = await request(`/api/session-calendar?date=${encodeURIComponent(date)}`);
      if (current !== revision || input.value !== date) return;
      if (!day.session || date > today) {
        show(`No session · ${longDate(date)}`, day.reason || "Choose another Saturday.");
        return;
      }
      const { checkInStart, checkOutEnd } = day.schedule;
      const hours = `${displayTime(checkInStart)} – ${displayTime(checkOutEnd)}`;
      show(`${day.program} · ${longDate(date)}`, day.holiday ? `${hours} · Session held on ${day.holiday}` : hours, true);
    } catch (error) {
      if (current !== revision || input.value !== date) return;
      show("Could not check this session", errorText(error));
      box.insertAdjacentHTML("beforeend", '<button type="button" class="btn btn-secondary btn-small">Try again</button>');
      box.querySelector("button").addEventListener("click", checkDate);
    }
  }
  input.addEventListener("change", () => {
    form.querySelector(".form-error").textContent = "";
    checkDate();
  });
  checkDate();
}

async function renderExcuses(main) {
  const student = state.user.role === "student";
  const admin = state.user.role === "admin";
  const requests = await request("/api/excuses");
  const description = student
    ? "Send your letter to your section facilitator. You can edit it until a decision is made."
    : admin
      ? "Review and decide excuse-letter requests from students across sections."
      : "Review and decide excuse-letter requests from students in your section.";
  const standalone = state.activeView === "letters";
  main.innerHTML = `${standalone ? heading("Excuse letters", description) : `<div class="submission-section-heading"><h2>Excuse letters</h2><p>${description}</p></div>`}
    ${student ? `<section class="panel"><div class="panel-head"><div><h2>Submit an excuse letter</h2><p>${uploadHint}. A request does not automatically change an attendance record.</p></div></div>
      <form id="excuse-form">${excuseDateField()}
        <div class="field"><label>Reason</label><textarea name="reason" maxlength="2000" required></textarea></div>
        <div class="field"><label>Excuse letter attachments</label><input name="files" type="file" multiple required></div>
        <div id="excuse-message" class="form-error"></div><button class="btn btn-primary" type="submit">Submit for review</button>
      </form>
    </section>` : ""}
    <section class="panel"><div class="panel-head"><div><h2>${student ? "My requests" : "Requests to review"}</h2><p>${requests.length} request${requests.length === 1 ? "" : "s"}</p></div></div>
      ${requests.length ? `<div class="assignment-list">${requests.map((item) => `<article class="assignment-card">
        <div class="assignment-top"><div><h3>${student ? escapeHtml(displayDate(item.session_date)) : `${escapeHtml(item.full_name)} · ${escapeHtml(displayDate(item.session_date))}`}</h3>
          <p>${escapeHtml(item.reason)}</p><div class="assignment-meta">${student ? "" : `${escapeHtml(item.username)} · ${escapeHtml(item.section_name || "—")} · `}${item.reviewed_at ? `Reviewed ${escapeHtml(displayDate(item.reviewed_at.slice(0, 10)))} by ${escapeHtml(item.reviewer_name || "staff")}` : `Submitted ${escapeHtml(displayDate(item.created_at.slice(0, 10)))}`}</div>
        </div><span class="badge ${item.status === "approved" ? "submitted" : item.status === "rejected" ? "absent" : "not-yet"}">${escapeHtml(excuseStatusLabels[item.status] || item.status)}</span></div>
        ${attachmentLinks(item.files)}
        ${student && item.status === "pending" ? `<button type="button" class="btn btn-secondary btn-small edit-letter" data-edit-letter="${item.id}">Edit letter</button>` : ""}
        ${!student && item.status === "pending" ? `<div class="toolbar" style="margin-top:12px"><button class="btn btn-primary btn-small" data-review-excuse="${item.id}" data-status="approved">Excused</button><button class="btn btn-danger btn-small" data-review-excuse="${item.id}" data-status="rejected">Unexcused</button></div>` : ""}
      </article>`).join("")}</div>` : `<div class="empty">${student ? "You have not submitted any excuse letters." : "There are no excuse letters waiting for review."}</div>`}
    </section>`;
  if (student) bindExcuseDate(main.querySelector("#excuse-form"));
  main.querySelectorAll("[data-edit-letter]").forEach((button) => button.addEventListener("click", () => {
    const item = requests.find((letter) => String(letter.id) === button.dataset.editLetter);
    openFormModal({
      title: "Edit excuse letter",
      onOpen: bindExcuseDate,
      fields: `${excuseDateField(item.session_date)}
        <label class="field">Reason<textarea name="reason" maxlength="2000" required>${escapeHtml(item.reason)}</textarea></label>
        ${attachmentEditor(item.files)}
        <label class="field">Add supporting files (${uploadHint})<input type="file" name="files" multiple></label>`,
      submitLabel: "Save changes",
      async onSubmit(values, form) {
        await request(`/api/excuses/${item.id}`, { method: "PUT", body: new FormData(form) });
        await renderExcuses(main);
        showToast("Excuse letter updated.");
      }
    });
  }));
  document.getElementById("excuse-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = document.getElementById("excuse-message");
    message.textContent = "";
    try {
      await request("/api/excuses", { method: "POST", body: new FormData(event.currentTarget) });
      await renderExcuses(main);
    } catch (error) {
      message.textContent = errorText(error);
    }
  });
  document.querySelectorAll("[data-review-excuse]").forEach((button) => button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await request(`/api/excuses/${encodeURIComponent(button.dataset.reviewExcuse)}`, {
        method: "PATCH",
        body: { status: button.dataset.status }
      });
      refreshNavigationCounts();
      await renderExcuses(main);
    } catch (error) {
      const currentError = document.getElementById("excuse-message");
      if (currentError) currentError.textContent = errorText(error);
      else {
        const element = document.createElement("div");
        element.className = "form-error";
        element.textContent = errorText(error);
        main.prepend(element);
      }
      button.disabled = false;
    }
  }));
}

const uploadLimit = location.hostname.endsWith(".vercel.app") ? 4 : 30;
const maxAttachments = 5;
const uploadHint = `Any file type · up to ${maxAttachments} files · ${uploadLimit === 4 ? "4 MiB total" : "10 MiB each, 30 MiB total"}`;

async function validateUpload(body) {
  const photo = body.get("photo");
  const files = (photo ? [photo] : body.getAll("files")).filter((file) => file instanceof File && file.name);
  if (files.length > maxAttachments) throw new Error(`Select up to ${maxAttachments} files.`);
  if (files.reduce((sum, file) => sum + file.size, 0) > uploadLimit * 1024 * 1024) {
    throw new Error(`Choose smaller files. The combined limit is ${uploadLimit} MiB.`);
  }
  for (const file of files) {
    const limit = photo ? 3 : 10;
    if (!file.size) throw new Error(`${file.name} is empty. Choose a different file.`);
    if (file.size > limit * 1024 * 1024) throw new Error(`${file.name} exceeds the ${limit} MiB limit.`);
    const ext = file.name.match(/\.([^.]+)$/)?.[1].toLowerCase();
    const signature = { pdf: "255044462d", png: "89504e470d0a1a0a", jpg: "ffd8ff", jpeg: "ffd8ff" }[ext];
    if (photo && !["jpg", "jpeg", "png"].includes(ext)) {
      throw new Error(`Invalid photo: ${file.name}. Choose a JPG or PNG image.`);
    }
    if (typeof signature !== "string") continue;
    const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const header = [...bytes].map((n) => n.toString(16).padStart(2, "0")).join("");
    if (!header.startsWith(signature)) throw new Error(`${file.name} doesn't match its file type. Select the original file.`);
  }
}

// Multiple attachments: choosing files again ADDS them to the ones already chosen (instead of replacing them).
// The chosen files are listed under the box, each with a Remove button. Runs before the upload check below.
const fileKey = (file) => `${file.name}|${file.size}|${file.lastModified}`;

function renderChosenFiles(input) {
  let list = input.parentElement.querySelector(".chosen-files");
  if (!list) {
    list = document.createElement("ul");
    list.className = "chosen-files";
    list.setAttribute("aria-label", "Chosen files");
    // The list sits inside the field's label: clicking it should not open the file dialog again.
    list.addEventListener("click", (event) => { if (!event.target.closest("button")) event.preventDefault(); });
    input.after(list);
  }
  const files = [...input.files];
  list.hidden = !files.length;
  list.innerHTML = files.map((file, index) => `<li><span class="chosen-file-name">${escapeHtml(file.name)}</span><small>${formatFileSize(file.size)}</small>
    <button type="button" class="chosen-file-remove" data-remove-chosen="${index}" aria-label="Remove ${escapeHtml(file.name)}">Remove</button></li>`).join("")
    + (files.length ? `<li class="chosen-files-count">${files.length} of ${maxAttachments} files · choose files again to add more</li>` : "");
}

function setChosenFiles(input, files) {
  const transfer = new DataTransfer();
  files.forEach((file) => transfer.items.add(file));
  input._chosenFiles = files;
  input.files = transfer.files;
  renderChosenFiles(input);
}

document.addEventListener("change", (event) => {
  const input = event.target;
  if (!input.matches('input[type="file"][name="files"][multiple]') || input._skipMerge) return;
  if (typeof DataTransfer !== "function") return;
  const kept = input._chosenFiles || [];
  const seen = new Set(kept.map(fileKey));
  const added = [...input.files].filter((file) => !seen.has(fileKey(file)));
  setChosenFiles(input, [...kept, ...added]);
}, true);

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-chosen]");
  if (!button) return;
  const input = button.closest(".chosen-files")?.parentElement.querySelector('input[type="file"][name="files"]');
  if (!input) return;
  const files = [...input.files];
  files.splice(Number(button.dataset.removeChosen), 1);
  setChosenFiles(input, files);
  // Re-run the upload check on what is left.
  input._skipMerge = true;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  input._skipMerge = false;
  input.focus();
});

document.addEventListener("reset", (event) => {
  event.target.querySelectorAll?.('input[type="file"][name="files"][multiple]').forEach((input) => {
    input._chosenFiles = [];
    setTimeout(() => renderChosenFiles(input));
  });
});

document.addEventListener("change", async (event) => {
  const input = event.target;
  if (!input.matches('input[type="file"][name="files"], input[type="file"][name="photo"]')) return;
  const selection = input.files;
  input.setCustomValidity("");
  let error = input.parentElement.querySelector(".file-feedback");
  if (!error) {
    error = document.createElement("span");
    error.className = "file-feedback form-error";
    error.setAttribute("role", "alert");
    input.after(error);
  }
  error.textContent = "";
  try {
    await validateUpload(new FormData(input.form));
  } catch (failure) {
    if (selection !== input.files) return;
    error.textContent = errorText(failure);
    input.setCustomValidity(error.textContent);
  }
});

function attachmentLinks(files) {
  if (!files?.length) return "";
  return `<div class="attachment-list">${files.map((file) => {
    const name = escapeHtml(file.name);
    const label = `<span>${name} <small>(${formatFileSize(file.size)})</small></span>`;
    if (!/\.(pdf|jpe?g|png|xlsx|csv)$/i.test(file.name)) {
      return `<a class="preview-link" href="/api/files/${encodeURIComponent(file.id)}" download="${name}">${label} <strong>Download</strong></a>`;
    }
    return `<button type="button" class="preview-link" data-preview-file="${file.id}" data-file-name="${name}">${label} <strong>Preview</strong></button>`;
  }).join("")}</div>`;
}

function attachmentEditor(files, revision = false) {
  if (!files?.length) return "";
  return `<fieldset class="file-choices"><legend>${revision ? "Files to keep in this revision" : "Current attachments"}</legend>
    ${files.map((file) => `<div>${attachmentLinks([file])}<label><input type="checkbox" name="${revision ? "keepFile" : "removeFile"}" value="${file.id}" ${revision ? "checked" : ""}>${revision ? "Keep" : "Remove"}</label></div>`).join("")}
    <small>${revision ? "Uncheck a file to replace it. Earlier versions stay in your history." : "To replace a file, mark it for removal and choose a new one below."}</small></fieldset>`;
}

document.addEventListener("click", async (event) => {
  const trigger = event.target.closest("[data-preview-file]");
  if (!trigger) return;
  const dialog = document.createElement("dialog");
  const name = trigger.dataset.fileName;
  dialog.className = "file-preview";
  dialog.setAttribute("aria-label", `Preview of ${name}`);
  dialog.innerHTML = `<div class="panel-head"><h2>${escapeHtml(name)}</h2><button type="button" class="btn btn-secondary btn-small" autofocus>Close</button></div>
    <div class="preview-body" role="status">Loading preview…</div>
    <div class="modal-actions"><a class="btn btn-primary hidden" download="${escapeHtml(name)}">${icons.download} Download</a></div>`;
  const body = dialog.querySelector(".preview-body");
  const download = dialog.querySelector("a");
  const controller = new AbortController();
  dialog.querySelector("button").onclick = () => dialog.close();
  dialog.addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopPropagation(); });
  dialog.addEventListener("close", () => {
    controller.abort();
    if (download.href.startsWith("blob:")) URL.revokeObjectURL(download.href);
    dialog.remove();
    if (trigger.isConnected) trigger.focus();
  });
  document.body.appendChild(dialog);
  dialog.showModal();
  try {
    const response = await fetch(`/api/files/${encodeURIComponent(trigger.dataset.previewFile)}`, { signal: controller.signal });
    if (!response.ok) throw new Error("This file is unavailable or you no longer have access.");
    const file = await response.blob();
    if (!dialog.open) return;
    // Keep the original download available even when a workbook cannot be previewed.
    download.href = response.url;
    download.classList.remove("hidden");
    if (/\.(xlsx|csv)$/i.test(name)) {
      await previewSpreadsheet(body, file, name);
      return;
    }
    if (!["image/jpeg", "image/png", "application/pdf"].includes(file.type)) {
      body.textContent = "Download the file to open it on your device.";
      return;
    }
    download.href = URL.createObjectURL(file);
    const view = document.createElement(file.type === "application/pdf" ? "iframe" : "img");
    view.title = name;
    view.alt = name;
    view.src = download.href;
    view.onerror = () => { body.textContent = "Preview unavailable. You can still download this file."; };
    body.replaceChildren(view);
  } catch (error) {
    body.textContent = errorText(error);
  }
});

// Show worksheet values locally. Never send student files to an external viewer.
async function previewSpreadsheet(body, file, name) {
  const maxRows = 50;
  const maxColumns = 20;
  try {
    const [sheet] = /\.csv$/i.test(name)
      ? [{ name: "CSV", rows: parseCsvText(await file.slice(0, 256 * 1024).text()) }]
      : await parseXlsxSheets(await file.arrayBuffer(), { maxRows, maxColumns });
    if (!sheet.rows.length) throw new Error("Empty worksheet");
    const rows = sheet.rows.slice(0, maxRows);
    const width = Math.min(maxColumns, Math.max(...rows.map((row) => row.length)));
    if (!width) throw new Error("Empty worksheet");
    const columns = Array.from({ length: width }, (_, i) => i);
    const cellText = (value) => {
      const text = String(value ?? "");
      return escapeHtml(text.length > 300 ? text.slice(0, 300) + "…" : text);
    };
    body.innerHTML = `<p class="subtle">${cellText(sheet.name)} · Preview of up to ${maxRows} rows and ${maxColumns} columns. Download for the full file.</p>
      <div class="sheet-preview" tabindex="0"><table aria-label="Spreadsheet preview">
      <thead><tr>${columns.map((i) => `<th scope="col">${columnLetter(i)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((row) => `<tr>${columns.map((i) => `<td>${cellText(row[i])}</td>`).join("")}</tr>`).join("")}</tbody>
      </table></div>`;
  } catch {
    body.textContent = "This spreadsheet can’t be previewed. Download it to open it in your spreadsheet app.";
  }
}

function formatFileSize(size) {
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes < 0) return "Unknown size";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function renderAssignmentCard(item, staff, facilitator) {
  const dateRange = `${item.open_date ? `Opens ${escapeHtml(displayDate(item.open_date))}` : "Open now"} · ${item.due_date ? `Closes ${escapeHtml(displayDate(item.due_date))}` : "No closing date"}`;
  if (staff) {
    const audience = item.section_name ? escapeHtml(item.section_name) : facilitator ? "All sections" : "";
    return `<article class="assignment-card"><div class="assignment-top"><div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.instructions)}</p></div><span class="badge">${Number(item.submission_count)} submitted</span></div><div class="assignment-meta">${dateRange} · Posted ${escapeHtml(displayDate(item.created_at.slice(0, 10)))}${audience ? ` · ${audience}` : ""}</div>${attachmentLinks(item.files)}${assignmentActionButtons(item)}</article>`;
  }
  const submitted = Boolean(item.submission);
  const unopened = item.open_date && state.today < item.open_date;
  const expired = item.due_date && state.today > item.due_date;
  const action = submitted
    ? (unopened || expired ? "View response" : "View / revise response")
    : item.is_activity ? "Open activity" : "Open assignment";
  return `<article class="assignment-card"><div class="assignment-top"><div><h3><button class="assignment-title-button" type="button" data-open-assignment="${item.id}">${escapeHtml(item.title)}</button></h3><p>${escapeHtml(item.instructions)}</p></div><span class="badge ${submitted ? "submitted" : unopened || expired ? "absent" : "not-yet"}">${submitted ? "Submitted" : unopened ? "Upcoming" : expired ? "Closed" : "Open"}</span></div><div class="assignment-meta">${dateRange}${item.submitted_at ? ` · Last submitted ${escapeHtml(displayDate(item.submitted_at.slice(0, 10)))}` : ""}</div>
    <div class="activity-card-actions"><button class="btn btn-primary btn-small" type="button" data-open-assignment="${item.id}">${action}</button></div>
  </article>`;
}

function showStudentAssignment(assignment, main, trigger) {
  const unopened = assignment.open_date && state.today < assignment.open_date;
  const expired = assignment.due_date && state.today > assignment.due_date;
  const canSubmit = !unopened && !expired;
  const dateRange = `${assignment.open_date ? `Opens ${escapeHtml(displayDate(assignment.open_date))}` : "Open now"} · ${assignment.due_date ? `Closes ${escapeHtml(displayDate(assignment.due_date))}` : "No closing date"}`;
  const root = document.createElement("div");
  root.className = "modal-backdrop activity-modal-backdrop";
  root.innerHTML = `<section class="modal activity-modal" role="dialog" aria-modal="true" aria-labelledby="student-assignment-title">
    <div class="student-report-modal-head"><h2 id="student-assignment-title">${escapeHtml(assignment.title)}</h2><button class="btn btn-secondary btn-small" type="button" data-close-activity>Close</button></div>
    <p class="activity-instructions">${escapeHtml(assignment.instructions)}</p>
    <div class="assignment-meta">${dateRange}</div>
    ${attachmentLinks(assignment.files)}
    ${canSubmit ? `<form data-submit-assignment="${assignment.id}">
      <label class="field"><span class="muted" style="font-size:11px;font-weight:700">${assignment.submission ? "Revise your response" : "Your response"}</span><textarea name="content" maxlength="10000" required placeholder="Write your response…">${escapeHtml(assignment.submission || "")}</textarea></label>
      ${attachmentEditor(assignment.submissionFiles, true)}
      <div class="field"><label>Submission attachments (${uploadHint})</label><input name="files" type="file" multiple></div>
      <div class="submission-message" role="alert"></div><button class="btn btn-primary btn-small" type="submit">${assignment.submission ? "Submit revision" : "Submit response"}</button>
    </form>` : `<p class="activity-closed-message">${unopened ? `This activity opens ${escapeHtml(displayDate(assignment.open_date))}.` : "The submission period has closed."}</p>${assignment.submission ? `<section class="activity-prior-response"><h3>Your submitted response</h3><p>${escapeHtml(assignment.submission)}</p>${attachmentLinks(assignment.submissionFiles)}</section>` : ""}`}
    ${assignment.submission ? `<button class="btn btn-secondary btn-small activity-history-button" type="button" data-student-history>Submission history</button>` : ""}
  </section>`;
  document.body.appendChild(root);
  const close = () => {
    root.remove();
    document.removeEventListener("keydown", handleKeydown);
    if (trigger.isConnected) trigger.focus();
  };
  const handleKeydown = (event) => {
    if (event.key === "Escape") close();
  };
  root.addEventListener("click", (event) => {
    if (event.target === root || event.target.closest("[data-close-activity]")) close();
  });
  document.addEventListener("keydown", handleKeydown);
  root.querySelector("[data-close-activity]").focus();
  root.querySelector("[data-student-history]")?.addEventListener("click", () => {
    close();
    showStudentSubmissionHistory(assignment.id, assignment.title);
  });
  root.querySelector("[data-submit-assignment]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submitButton = form.querySelector('button[type="submit"]');
    const message = form.querySelector(".submission-message");
    submitButton.disabled = true;
    message.textContent = "";
    try {
      await request(`/api/assignments/${assignment.id}/submissions`, {
        method: "POST",
        body: new FormData(form)
      });
      close();
      refreshNavigationCounts();
      await (typeof main === "function" ? main() : renderAssignments(main));
    } catch (error) {
      message.textContent = errorText(error);
      submitButton.disabled = false;
    }
  });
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
    modal.querySelector(".loading").outerHTML = submissions.length ? `<div class="submission-history-list">${submissions.map((item) => `<article class="panel"><strong>${escapeHtml(item.full_name)}</strong> · ${escapeHtml(item.username)} · ${escapeHtml(item.section_name || "—")}<div class="assignment-meta">Submitted ${escapeHtml(displayDate(item.submitted_at.slice(0, 10)))}</div><p>${escapeHtml(item.content)}</p>${attachmentLinks(item.files)}</article>`).join("")}</div>` : `<div class="empty">No submissions yet.</div>`;
  } catch (error) {
    root.querySelector(".loading").textContent = errorText(error);
  }
}

async function showStudentSubmissionHistory(id, title) {
  const root = document.createElement("div");
  root.className = "modal-backdrop";
  root.innerHTML = `<div class="modal" style="width:min(100%,700px);text-align:left"><h2>${escapeHtml(title)} — submission history</h2><div class="loading">Loading history…</div><button class="btn btn-secondary" id="close-student-history">Close</button></div>`;
  document.body.appendChild(root);
  root.addEventListener("click", (event) => {
    if (event.target === root || event.target.id === "close-student-history") root.remove();
  });
  try {
    const history = await request(`/api/assignments/${encodeURIComponent(id)}/history`);
    const loading = root.querySelector(".loading");
    loading.outerHTML = history.length
      ? `<div class="submission-history-list">${history.map((item, index) => `<article class="panel"><strong>Revision ${index + 1}</strong><div class="assignment-meta">${escapeHtml(displayDate(item.submitted_at.slice(0, 10)))}</div><p>${escapeHtml(item.content)}</p>${attachmentLinks(item.files)}</article>`).join("")}</div>`
      : `<div class="empty">No submissions yet.</div>`;
  } catch (error) {
    root.querySelector(".loading").textContent = errorText(error);
  }
}

// ---------- Shared dialogs ----------

// Opens a form in a dialog. onSubmit receives the form values; throwing shows the error in the dialog.
function openFormModal({ title, description = "", fields, submitLabel, danger = false, onSubmit, onOpen }) {
  const root = document.createElement("div");
  root.className = "modal-backdrop";
  root.innerHTML = `<form class="modal form-modal" role="dialog" aria-modal="true" aria-labelledby="form-modal-title">
    <h2 id="form-modal-title">${escapeHtml(title)}</h2>
    ${description ? `<p class="subtle form-modal-description">${description}</p>` : ""}
    ${fields}
    <div class="form-error" role="alert"></div>
    <div class="modal-actions"><button type="button" class="btn btn-secondary" data-cancel>Cancel</button><button type="submit" class="btn ${danger ? "btn-danger-solid" : "btn-primary"}">${escapeHtml(submitLabel)}</button></div>
  </form>`;
  document.body.appendChild(root);
  const form = root.querySelector("form");
  const previousFocus = document.activeElement;
  const close = () => {
    root.remove();
    document.removeEventListener("keydown", handleKeydown);
    if (previousFocus?.isConnected) previousFocus.focus();
  };
  const handleKeydown = (event) => {
    if (event.key === "Escape") close();
  };
  document.addEventListener("keydown", handleKeydown);
  root.addEventListener("click", (event) => {
    if (event.target === root || event.target.closest("[data-cancel]")) close();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    const error = form.querySelector(".form-error");
    submit.disabled = true;
    error.textContent = "";
    try {
      const completed = await onSubmit(Object.fromEntries(new FormData(form)), form);
      if (completed === false) submit.disabled = false;
      else close();
    } catch (failure) {
      error.textContent = errorText(failure);
      submit.disabled = false;
    }
  });
  onOpen?.(form);
  (form.querySelector("input:not([type=hidden]), select, textarea") || form.querySelector("button[type=submit]")).focus();
  return { close, form };
}

function confirmAction({ title, message, confirmLabel, onConfirm }) {
  return openFormModal({ title, description: message, fields: "", submitLabel: confirmLabel, danger: true, onSubmit: onConfirm });
}

function showToast(message, tone = "good") {
  document.querySelector(".toast")?.remove();
  const toast = document.createElement("div");
  toast.className = `toast ${tone}`;
  toast.setAttribute("role", tone === "bad" ? "alert" : "status");
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 5000);
}

function displayTimestamp(value) {
  if (!value) return "—";
  const date = new Date(`${String(value).replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-PH", { timeZone: state.timeZone, dateStyle: "medium", timeStyle: "short" }).format(date);
}

function downloadCsv(fileName, rows) {
  const cell = (value) => {
    const text = value === null || value === undefined ? "" : String(value);
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const blob = new Blob([`﻿${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// ---------- Assignments: index, actions, archives ----------

function submissionTabs() {
  const staff = ["admin", "facilitator"].includes(state.user.role);
  return [
    ["index", "Index"],
    ["assignments", "Assignments"],
    ["excuses", "Excuse letters"],
    ...(staff ? [["archives", "Archives"]] : [])
  ];
}

function canManageAssignment(item) {
  return state.user.role === "admin" ||
    (state.user.role === "facilitator" && Boolean(item.section_id) && item.section_id === state.user.sectionId);
}

function assignmentStatus(item) {
  if (item.archived_at) return ["Archived", "not-yet"];
  if (item.open_date && state.today < item.open_date) return ["Upcoming", "not-yet"];
  if (item.due_date && state.today > item.due_date) return ["Closed", "absent"];
  return ["Open", "submitted"];
}

function assignmentActionButtons(item, { compact = false } = {}) {
  const manage = canManageAssignment(item);
  const archived = Boolean(item.archived_at);
  const label = (full, short) => compact ? short : full;
  return `<div class="row-actions">
    <button class="btn btn-secondary btn-small" type="button" data-submissions="${item.id}" data-title="${escapeHtml(item.title)}">${label("Review submissions & history", "Review")}</button>
    ${manage && !archived ? `<button class="btn btn-secondary btn-small" type="button" data-edit-assignment="${item.id}">Edit</button>` : ""}
    ${manage ? `<button class="btn btn-secondary btn-small" type="button" data-archive-assignment="${item.id}" data-archive="${archived ? "false" : "true"}">${archived ? "Restore" : "Archive"}</button>` : ""}
    ${archived && state.user.role === "admin" ? `<button class="btn btn-primary btn-small" type="button" data-nas-assignment="${item.id}">Send to NAS</button>` : ""}
    ${manage ? `<button class="btn btn-danger btn-small" type="button" data-delete-assignment="${item.id}">Delete</button>` : ""}
  </div>`;
}

function bindAssignmentActions(container, items, rerender) {
  const find = (id) => items.find((item) => String(item.id) === String(id));
  container.querySelectorAll("[data-submissions]").forEach((button) => button.addEventListener("click", () => showSubmissions(button.dataset.submissions, button.dataset.title)));
  container.querySelectorAll("[data-edit-assignment]").forEach((button) => button.addEventListener("click", () => {
    const item = find(button.dataset.editAssignment);
    if (!item) return;
    openFormModal({
      title: "Edit assignment",
      description: "Students see the changes right away. Existing submissions are kept.",
      fields: `<div class="field"><label for="edit-assignment-title">Title</label><input id="edit-assignment-title" name="title" maxlength="120" required value="${escapeHtml(item.title)}"></div>
        <div class="field"><label for="edit-assignment-instructions">Instructions / reflection prompt</label><textarea id="edit-assignment-instructions" name="instructions" maxlength="5000" required>${escapeHtml(item.instructions)}</textarea></div>
        <div class="field-row"><label class="field">Opens on (optional)<input name="openDate" type="date" value="${escapeHtml(item.open_date || "")}"></label><label class="field">Closes on (optional)<input name="dueDate" type="date" value="${escapeHtml(item.due_date || "")}"></label></div>
        ${attachmentEditor(item.files)}
        <label class="field">Add attachments (${uploadHint})<input name="files" type="file" multiple></label>`,
      submitLabel: "Save changes",
      async onSubmit(values, form) {
        await request(`/api/assignments/${encodeURIComponent(item.id)}`, { method: "PATCH", body: new FormData(form) });
        showToast(`Saved "${values.title.trim()}".`);
        await rerender();
      }
    });
  }));
  container.querySelectorAll("[data-archive-assignment]").forEach((button) => button.addEventListener("click", async () => {
    const item = find(button.dataset.archiveAssignment);
    const archive = button.dataset.archive === "true";
    button.disabled = true;
    try {
      await request(`/api/assignments/${encodeURIComponent(button.dataset.archiveAssignment)}/archive`, { method: "POST", body: { archived: archive } });
      showToast(archive ? `"${item?.title}" moved to Archives. Students no longer see it.` : `"${item?.title}" restored. Students can see it again.`);
      await rerender();
    } catch (error) {
      showToast(errorText(error), "bad");
      button.disabled = false;
    }
  }));
  container.querySelectorAll("[data-delete-assignment]").forEach((button) => button.addEventListener("click", () => {
    const item = find(button.dataset.deleteAssignment);
    if (!item) return;
    confirmAction({
      title: "Delete assignment?",
      message: `<strong>${escapeHtml(item.title)}</strong> and all of its student submissions, revisions, and attachments will be permanently deleted. To keep a copy, archive it and send it to the NAS first.`,
      confirmLabel: "Delete permanently",
      async onConfirm() {
        await request(`/api/assignments/${encodeURIComponent(item.id)}`, { method: "DELETE" });
        showToast(`Deleted "${item.title}".`);
        await rerender();
      }
    });
  }));
  container.querySelectorAll("[data-nas-assignment]").forEach((button) => button.addEventListener("click", async () => {
    const original = button.textContent;
    button.disabled = true;
    button.textContent = "Sending…";
    try {
      const result = await request(`/api/assignments/${encodeURIComponent(button.dataset.nasAssignment)}/nas`, { method: "POST", body: {} });
      showToast(`Sent ${result.fileName} (${formatFileSize(result.size)}) to the NAS.`);
      await rerender();
    } catch (error) {
      showToast(errorText(error), "bad");
      button.disabled = false;
      button.textContent = original;
    }
  }));
}

async function renderAssignmentIndex(main) {
  const assignments = await request("/api/assignments");
  const staff = ["admin", "facilitator"].includes(state.user.role);
  const rows = assignments.map((item, index) => {
    const [status, tone] = assignmentStatus(item);
    const audience = item.section_name || "All sections";
    const studentStatus = item.submission ? ["Submitted", "submitted"] : [status, tone];
    return `<tr data-index-row data-search="${escapeHtml(`${item.title} ${audience}`.toLowerCase())}">
      <td>${index + 1}</td>
      <td class="person">${staff ? escapeHtml(item.title) : `<button class="assignment-title-button" type="button" data-open-assignment="${item.id}">${escapeHtml(item.title)}</button>`}</td>
      ${staff ? `<td>${escapeHtml(audience)}</td>` : ""}
      <td>${item.open_date ? escapeHtml(displayDate(item.open_date)) : "Open now"}</td>
      <td>${item.due_date ? escapeHtml(displayDate(item.due_date)) : "No closing date"}</td>
      <td><span class="badge ${staff ? tone : studentStatus[1]}">${staff ? status : studentStatus[0]}</span></td>
      ${staff ? `<td>${Number(item.submission_count)}</td><td>${assignmentActionButtons(item, { compact: true })}</td>` : `<td><button class="btn btn-primary btn-small" type="button" data-open-assignment="${item.id}">Open</button></td>`}
    </tr>`;
  }).join("");
  const headers = `<th>#</th><th>Title</th>${staff ? "<th>Audience</th>" : ""}<th>Opens</th><th>Closes</th><th>Status</th>${staff ? "<th>Submitted</th><th>Actions</th>" : "<th>Action</th>"}`;
  main.innerHTML = `<div class="submission-section-heading"><h2>Assignment index</h2><p>Every active assignment and activity at a glance. Archived ones are in ${staff ? "Archives" : "your instructor's archives"}.</p></div>
    <section class="panel"><div class="panel-head"><div><h2>All assignments</h2><p id="index-count">${assignments.length} assignment${assignments.length === 1 ? "" : "s"}</p></div>
      <label class="search-field" for="index-search">Search<input id="index-search" type="search" placeholder="Title or section" autocomplete="off"></label></div>
      ${assignments.length ? `<div class="table-wrap"><table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table></div><div id="index-empty" class="empty hidden">No assignments match your search.</div>` : `<div class="empty">No assignments have been posted yet.</div>`}
    </section>`;
  document.getElementById("index-search").addEventListener("input", (event) => {
    const query = event.currentTarget.value.trim().toLowerCase();
    let visible = 0;
    main.querySelectorAll("[data-index-row]").forEach((row) => {
      const show = !query || row.dataset.search.includes(query);
      row.classList.toggle("hidden", !show);
      if (show) visible += 1;
    });
    document.getElementById("index-empty")?.classList.toggle("hidden", visible !== 0);
    document.getElementById("index-count").textContent = `${visible} assignment${visible === 1 ? "" : "s"}`;
  });
  if (staff) {
    bindAssignmentActions(main, assignments, () => renderAssignmentIndex(main));
  } else {
    main.querySelectorAll("[data-open-assignment]").forEach((button) => button.addEventListener("click", () => {
      const assignment = assignments.find((item) => String(item.id) === button.dataset.openAssignment);
      if (assignment) showStudentAssignment(assignment, () => renderAssignmentIndex(main), button);
    }));
  }
}

async function renderArchives(main) {
  const admin = state.user.role === "admin";
  const [archived, exportData] = await Promise.all([
    request("/api/assignments?archived=1"),
    admin ? request("/api/archives/exports") : Promise.resolve(null)
  ]);
  const nas = exportData?.nas;
  const nasPanel = admin ? `<section class="panel nas-panel"><div class="panel-head"><div><h2>NAS storage</h2>
      <p>${nas.configured
        ? `Connected. Archives are uploaded to <strong>${escapeHtml(nas.destination)}</strong> as ZIP files containing the assignment, a submissions spreadsheet, and every attachment.`
        : "Not connected yet. In Vercel, add the environment variables <strong>NAS_WEBDAV_URL</strong> (the NAS folder's WebDAV address), <strong>NAS_USERNAME</strong>, and <strong>NAS_PASSWORD</strong>, then redeploy."}</p></div>
      <span class="badge ${nas.configured ? "submitted" : "absent"}">${nas.configured ? "Connected" : "Not connected"}</span></div>
      ${nas.configured && archived.length ? `<button class="btn btn-primary btn-small" type="button" id="send-all-nas">Send all ${archived.length} archived to NAS</button>` : ""}
    </section>` : "";
  const cards = archived.map((item) => `<article class="assignment-card">
      <div class="assignment-top"><div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.instructions)}</p></div><span class="badge">${Number(item.submission_count)} submitted</span></div>
      <div class="assignment-meta">Archived ${escapeHtml(displayTimestamp(item.archived_at))} · Posted ${escapeHtml(displayDate(item.created_at.slice(0, 10)))} · ${escapeHtml(item.section_name || "All sections")}</div>
      ${attachmentLinks(item.files)}
      ${assignmentActionButtons(item)}
    </article>`).join("");
  const exportsPanel = admin ? `<section class="panel"><div class="panel-head"><div><h2>Sent to NAS</h2><p>Every archive upload, newest first.</p></div></div>
      ${exportData.exports.length ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Assignment</th><th>File</th><th>Size</th><th>Status</th><th>By</th></tr></thead><tbody>${exportData.exports.map((item) => `<tr>
        <td>${escapeHtml(displayTimestamp(item.created_at))}</td><td class="person">${escapeHtml(item.title)}</td><td class="file-name">${escapeHtml(item.file_name)}</td>
        <td>${formatFileSize(item.size_bytes)}</td><td><span class="badge ${item.status === "sent" ? "submitted" : "absent"}" ${item.error ? `title="${escapeHtml(item.error)}"` : ""}>${escapeHtml(item.status)}</span>${item.error ? `<div class="muted small-note">${escapeHtml(item.error)}</div>` : ""}</td><td>${escapeHtml(item.created_by_name || "—")}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Nothing has been sent to the NAS yet.</div>`}
    </section>` : "";
  main.innerHTML = `<div class="submission-section-heading"><h2>Archives</h2><p>Archived assignments are hidden from students and closed to new responses. Their submission history is kept until you delete it. Restore one to make it active again.</p></div>
    ${nasPanel}
    <section class="assignment-list">${archived.length ? cards : `<div class="panel empty">No archived assignments. Use Archive on an assignment to move it here.</div>`}</section>
    ${exportsPanel}`;
  bindAssignmentActions(main, archived, () => renderArchives(main));
  document.getElementById("send-all-nas")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    let sent = 0;
    const failures = [];
    for (const item of archived) {
      button.textContent = `Sending ${sent + failures.length + 1} of ${archived.length}…`;
      try {
        await request(`/api/assignments/${encodeURIComponent(item.id)}/nas`, { method: "POST", body: {} });
        sent += 1;
      } catch (error) {
        failures.push(`${item.title}: ${errorText(error)}`);
      }
    }
    showToast(failures.length ? `Sent ${sent} of ${archived.length}. ${failures[0]}` : `Sent all ${sent} archives to the NAS.`, failures.length ? "bad" : "good");
    await renderArchives(main);
  });
}

// ---------- Program lists and attendance sheets ----------

// ---------- Student names on lists and sheets ----------

const nameSuffixPattern = /^(jr\.?|sr\.?|ii|iii|iv|v|vi)$/i;

// Uses the stored name parts; older accounts only have a full name, which is split as "First … Last [Suffix]".
function nameParts(user) {
  if (user.last_name) {
    return { last: user.last_name, first: user.first_name || "", middle: user.middle_name || "", suffix: user.name_suffix || "", known: true };
  }
  const words = String(user.full_name || "").trim().split(/\s+/).filter(Boolean);
  const suffix = words.length > 2 && nameSuffixPattern.test(words[words.length - 1]) ? words.pop() : "";
  const last = words.length > 1 ? words.pop() : "";
  return { last, first: words.join(" "), middle: "", suffix, known: false };
}

// "LAST, FIRST MIDDLE", with "-" when the student has no middle name, as on the printed attendance sheet.
function sheetStudentName(user) {
  const name = nameParts(user);
  const last = [name.last, name.suffix].filter(Boolean).join(" ");
  const rest = name.known ? `${name.first} ${name.middle || "-"}` : name.first;
  return (last ? `${last}, ${rest}` : rest).replace(/\s+/g, " ").trim().toUpperCase();
}

// ---------- Excel (.xlsx) attendance sheets ----------

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// A plain (stored, uncompressed) ZIP file, which is all an .xlsx file needs.
function zipFiles(files) {
  const encoder = new TextEncoder();
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.data);
    const crc = crc32Bytes(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(12, 0x21, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(14, 0x21, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    directory.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const directorySize = directory.reduce((total, part) => total + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, new Uint8Array(end.buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

function xmlText(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function columnLetter(index) {
  let letters = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return letters;
}

// Cell styles in the workbook below: 1 heading (bold, centered), 2 heading (bold, left),
// 3 date line (bold, larger), 4 number (right), 5 text (left). Every cell has thin borders.
const sheetStyles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font><font><b/><sz val="12"/><name val="Arial"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function worksheetXml(sheet) {
  const frozen = sheet.freezeRows ?? 2;
  const rows = sheet.rows.map((row, rowIndex) => {
    const cells = row.cells.map((cell, columnIndex) => {
      const ref = `${columnLetter(columnIndex)}${rowIndex + 1}`;
      const value = cell.value;
      if (value === undefined || value === null || value === "") return `<c r="${ref}" s="${cell.style}"/>`;
      if (typeof value === "number") return `<c r="${ref}" s="${cell.style}"><v>${value}</v></c>`;
      return `<c r="${ref}" s="${cell.style}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
    }).join("");
    return `<row r="${rowIndex + 1}" ht="${row.height}" customHeight="1">${cells}</row>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<sheetViews><sheetView workbookViewId="0">${frozen ? `<pane ySplit="${frozen}" topLeftCell="A${frozen + 1}" activePane="bottomLeft" state="frozen"/>` : ""}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${sheet.widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>
<sheetData>${rows}</sheetData>
${sheet.merges.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((range) => `<mergeCell ref="${range}"/>`).join("")}</mergeCells>` : ""}
<printOptions horizontalCentered="1"/>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>
<pageSetup orientation="portrait" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
}

function buildWorkbook(sheets) {
  const used = new Set();
  const names = sheets.map((sheet) => {
    const base = (sheet.name.replace(/[[\]:*?/\\']/g, " ").replace(/\s+/g, " ").trim() || "Sheet").slice(0, 31);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
  const files = [
    { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>` },
    { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names.map((name, index) => `<sheet name="${xmlText(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("")}</sheets>${sheets.some((sheet) => (sheet.titleRows ?? 2) > 0) ? `<definedNames>${names.map((name, index) => (sheets[index].titleRows ?? 2) > 0 ? `<definedName name="_xlnm.Print_Titles" localSheetId="${index}">'${xmlText(name)}'!$1:$${sheets[index].titleRows ?? 2}</definedName>` : "").join("")}</definedNames>` : ""}</workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/styles.xml", data: sheetStyles },
    ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, data: worksheetXml(sheet) }))
  ];
  return zipFiles(files);
}

function sheetDateLabel(date) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" })
    .format(new Date(`${date}T12:00:00Z`)).toUpperCase();
}

// One worksheet for a section, laid out like the printed NSTP attendance sheet.
function attendanceSheet({ sectionName, program, facilitators, date, students, times }) {
  const section = /section/i.test(sectionName) ? sectionName : `Section ${sectionName}`;
  const title = `${section} FACILITATOR (${facilitators.length ? facilitators.join(" / ") : "NOT ASSIGNED"})`.toUpperCase();
  const blank = (style) => ({ value: "", style });
  const rows = [
    { height: 18, cells: [blank(2), { value: title, style: 1 }, blank(1), blank(1), blank(1), blank(1), blank(1), { value: "TIME IN", style: 2 }, { value: "TIME OUT", style: 2 }] },
    { height: 20, cells: [blank(5), { value: `${sheetDateLabel(date)} (Please indicate your time of arrival on the attendance sheet.)`, style: 3 }, blank(3), blank(3), blank(3), blank(3), blank(3), blank(3), blank(3)] },
    ...students.map((student, index) => {
      const time = times.get(student.id) || {};
      return {
        height: 25,
        cells: [
          { value: index + 1, style: 4 },
          { value: sheetStudentName(student), style: 5 },
          { value: student.course || "", style: 5 },
          { value: student.year_level ? Number(student.year_level) : "", style: 4 },
          { value: student.program || "CWTS", style: 5 },
          { value: student.category || "", style: 5 },
          { value: student.username || "", style: 5 },
          { value: time.in || "", style: 5 },
          { value: time.out || "", style: 5 }
        ]
      };
    })
  ];
  const tab = program ? `${section.slice(0, 31 - program.length - 3).trim()} - ${program}` : section;
  return { name: tab, widths: [5, 40, 13, 5, 9, 16, 30, 13, 13], merges: ["B1:G1", "B2:I2"], rows };
}

// ---------- Program transfer (students request; admins and section facilitators review) ----------

const transferStatusLabels = { pending: "Pending", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled" };
const transferStatusBadges = { pending: "late", approved: "submitted", rejected: "absent", cancelled: "not-yet" };

function transferStatusBadge(status) {
  return `<span class="badge ${transferStatusBadges[status] || ""}">${escapeHtml(transferStatusLabels[status] || status)}</span>`;
}

function transferMove(from, to) {
  return `<span class="transfer-move"><span class="badge">${escapeHtml(from)}</span><span class="transfer-arrow" aria-label="to">→</span><span class="badge">${escapeHtml(to)}</span></span>`;
}

async function renderProgramTransfer(main) {
  if (state.user.role === "student") return renderStudentProgramTransfer(main);
  return renderProgramTransferReview(main);
}

async function renderStudentProgramTransfer(main) {
  const data = await request("/api/program-transfers");
  const pending = data.requests.find((item) => item.status === "pending");
  const choices = programList.filter((program) => program !== data.program);
  const windowNote = data.open
    ? `<div class="transfer-window is-open" role="status"><span class="transfer-window-icon" aria-hidden="true">${icons.schedule}</span><div><strong>Transfer period open until ${escapeHtml(displayDate(data.lastDate))}</strong><span>${data.daysLeft === 0 ? "Today is the last day" : `${data.daysLeft} day${data.daysLeft === 1 ? "" : "s"} left`} · You can ask to change your program within ${data.windowDays} days of enrollment (enrolled ${escapeHtml(displayDate(data.enrolledDate))}).</span></div></div>`
    : `<div class="transfer-window is-closed" role="status"><span class="transfer-window-icon" aria-hidden="true">${icons.lock}</span><div><strong>Transfer period closed on ${escapeHtml(displayDate(data.lastDate))}</strong><span>Program transfers can only be requested within ${data.windowDays} days of enrollment (enrolled ${escapeHtml(displayDate(data.enrolledDate))}). Your program can no longer be changed.</span></div></div>`;
  const form = !data.open || pending ? "" : `<form id="transfer-form" class="transfer-form">
      <div class="field-row">
        <label class="field">Move to<select name="toProgram" id="transfer-program" required><option value="">Choose a program</option>${choices.map((program) => `<option value="${program}">${program} · ${escapeHtml(programFullNames[program])}</option>`).join("")}</select></label>
        <div class="field transfer-current"><span>Current program</span><strong>${escapeHtml(data.program)} · ${escapeHtml(programFullNames[data.program] || "")}</strong></div>
      </div>
      <p id="transfer-category-note" class="transfer-category-note hidden" role="status"></p>
      <label class="field">Reason<textarea name="reason" id="transfer-reason" rows="3" minlength="5" maxlength="500" required placeholder="Why do you want to move to this program?"></textarea><span class="field-hint"><span id="transfer-reason-count">0</span>/500</span></label>
      <label class="field">Supporting files (optional)<input name="files" id="transfer-files" type="file" multiple><span class="field-hint">${uploadHint}.</span></label>
      <div id="transfer-error" class="form-error" role="alert"></div>
      <div class="transfer-actions"><button class="btn btn-primary" type="submit">${icons.transfer}<span>Send transfer request</span></button></div>
    </form>`;
  const pendingCard = pending ? `<div class="transfer-pending"><div><strong>Request waiting for review</strong><span>${transferMove(pending.fromProgram, pending.toProgram)} · sent ${escapeHtml(displayTimestamp(pending.createdAt))}</span><p>${escapeHtml(pending.reason)}</p>${attachmentLinks(pending.files)}</div><button class="btn btn-secondary btn-small" type="button" data-cancel-transfer="${pending.id}">Cancel request</button></div>` : "";
  main.innerHTML = `${heading("Program transfer", "Ask to move to another NSTP program during your first two weeks after enrollment.")}
    <section class="panel"><div class="panel-head"><div><h2>Your program</h2><p>${escapeHtml(data.program)} · ${escapeHtml(programFullNames[data.program] || "")}${data.category ? ` · Category: ${escapeHtml(data.category)}` : ""}</p></div></div>
      ${windowNote}
      ${pendingCard}
      ${form}
      ${data.open && pending ? `<p class="subtle transfer-help">You can have one request at a time. Cancel it to send a different one.</p>` : ""}
      ${data.open ? `<p class="subtle transfer-help">An admin reviews the request. If it is approved, your program changes right away.</p>` : ""}
    </section>
    <section class="panel"><div class="panel-head"><div><h2>Your requests</h2><p>${data.requests.length ? `${data.requests.length} request${data.requests.length === 1 ? "" : "s"}` : "No transfer requests yet."}</p></div></div>
      ${data.requests.length ? `<div class="table-wrap"><table><thead><tr><th>Request</th><th>Reason</th><th>Sent</th><th>Status</th><th>Reviewed by</th><th>Remarks</th></tr></thead><tbody>${data.requests.map((item) => `<tr>
        <td>${transferMove(item.fromProgram, item.toProgram)}</td><td class="transfer-reason">${escapeHtml(item.reason)}${attachmentLinks(item.files)}</td><td>${escapeHtml(displayTimestamp(item.createdAt))}</td><td>${transferStatusBadge(item.status)}</td>
        <td>${item.status === "approved" || item.status === "rejected" ? escapeHtml(item.reviewedByName || "—") : "—"}</td><td class="transfer-remarks">${escapeHtml(item.remarks || item.reviewNote || "—")}</td></tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">Requests you send will appear here with their status.</div>`}
    </section>`;
  const programSelect = document.getElementById("transfer-program");
  if (programSelect) {
    const note = document.getElementById("transfer-category-note");
    programSelect.addEventListener("change", () => {
      const allowed = categoryPrograms(data.category);
      const loses = data.category && allowed && programSelect.value && !allowed.includes(programSelect.value);
      note.classList.toggle("hidden", !loses);
      note.textContent = loses ? `Your category, ${data.category}, is not under ${programSelect.value}. It will be removed if the transfer is approved.` : "";
    });
    const reason = document.getElementById("transfer-reason");
    reason.addEventListener("input", () => { document.getElementById("transfer-reason-count").textContent = String(reason.value.length); });
    document.getElementById("transfer-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = event.currentTarget.querySelector("button[type=submit]");
      const body = new FormData(event.currentTarget);
      const values = Object.fromEntries(body);
      const files = document.getElementById("transfer-files").files;
      const errorBox = document.getElementById("transfer-error");
      if (files.length > maxAttachments) { errorBox.textContent = `Attach up to ${maxAttachments} files.`; return; }
      if ([...files].reduce((total, file) => total + file.size, 0) > 4 * 1024 * 1024) { errorBox.textContent = "The attachments are too large. Keep them under about 4 MB in total."; return; }
      errorBox.textContent = "";
      button.disabled = true;
      try {
        await request("/api/program-transfers", { method: "POST", body });
        showToast(`Transfer request sent: ${data.program} → ${values.toProgram}.`);
        await renderStudentProgramTransfer(main);
      } catch (error) {
        document.getElementById("transfer-error").textContent = errorText(error);
        button.disabled = false;
      }
    });
  }
  main.querySelector("[data-cancel-transfer]")?.addEventListener("click", (event) => {
    const id = event.currentTarget.dataset.cancelTransfer;
    confirmAction({
      title: "Cancel transfer request?",
      message: "Your program stays the same. You can send a new request while the transfer period is open.",
      confirmLabel: "Cancel request",
      onConfirm: async () => {
        await request(`/api/program-transfers/${encodeURIComponent(id)}/cancel`, { method: "POST" });
        showToast("Transfer request cancelled.");
        await renderStudentProgramTransfer(main);
      }
    });
  });
}

async function renderProgramTransferReview(main) {
  const data = await request("/api/program-transfers");
  const admin = state.user.role === "admin";
  const pending = data.requests.filter((item) => item.status === "pending");
  const history = data.requests.filter((item) => item.status !== "pending");
  const categoryWarning = (item) => {
    const allowed = categoryPrograms(item.category);
    return item.category && allowed && !allowed.includes(item.toProgram) ? `<div class="subtle transfer-warning">Category ${escapeHtml(item.category)} will be removed (not under ${escapeHtml(item.toProgram)}).</div>` : "";
  };
  main.innerHTML = `${heading("Program transfers", "Review students' requests to move to another NSTP program. Students can request only within two weeks of enrollment.")}
    <section class="panel"><div class="panel-head"><div><h2>Waiting for review</h2><p>Open a request to read the student's reason, then approve or reject it.</p></div><span class="badge ${pending.length ? "late" : ""}">${pending.length} pending</span></div>
      ${pending.length ? `<div class="table-wrap"><table class="transfer-pending-table"><thead><tr><th>Student</th><th>Section</th><th>Request</th><th>Reason</th><th>Sent</th><th>Action</th></tr></thead><tbody>${pending.map((item) => `<tr>
        <td><div class="person">${escapeHtml(item.studentName)}</div><div class="subtle">${escapeHtml(item.username)}</div></td>
        <td>${escapeHtml(item.sectionName || "—")}</td>
        <td>${transferMove(item.fromProgram, item.toProgram)}</td>
        <td><button type="button" class="transfer-reason-preview" data-review-transfer="${item.id}" title="Read the full reason">${escapeHtml(item.reason)}</button>${item.files?.length ? `<div class="subtle transfer-file-count">${item.files.length} attachment${item.files.length === 1 ? "" : "s"}</div>` : ""}</td>
        <td>${escapeHtml(displayTimestamp(item.createdAt))}</td>
        <td><button class="btn btn-primary btn-small" type="button" data-review-transfer="${item.id}">Review</button></td></tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">No transfer requests are waiting for review.</div>`}
    </section>
    <section class="panel"><div class="panel-head"><div><h2>Reviewed and cancelled</h2><p>${history.length} request${history.length === 1 ? "" : "s"}</p></div></div>
      ${history.length ? `<div class="table-wrap"><table><thead><tr><th>Student</th><th>Section</th><th>Request</th><th>Status</th><th>Reviewed by</th><th>Remarks</th><th>Date</th></tr></thead><tbody>${history.map((item) => `<tr>
        <td><div class="person">${escapeHtml(item.studentName)}</div><div class="subtle">${escapeHtml(item.username)}</div></td>
        <td>${escapeHtml(item.sectionName || "—")}</td>
        <td>${transferMove(item.fromProgram, item.toProgram)}</td>
        <td>${transferStatusBadge(item.status)}</td>
        <td>${item.status === "cancelled" ? "Cancelled by student" : escapeHtml(item.reviewedByName || "—")}</td>
        <td class="transfer-remarks">${escapeHtml(item.remarks || item.reviewNote || "—")}</td>
        <td>${escapeHtml(displayTimestamp(item.reviewedAt || item.createdAt))}</td></tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">Approved, rejected, and cancelled requests will appear here.</div>`}
    </section>`;
  // Each waiting request opens in a window that shows the full reason, with Approve and Reject.
  main.querySelectorAll("[data-review-transfer]").forEach((button) => button.addEventListener("click", () => {
    const item = pending.find((entry) => String(entry.id) === button.dataset.reviewTransfer);
    if (!item) return;
    const detail = (label, value) => `<div class="transfer-detail"><span>${label}</span><strong>${value}</strong></div>`;
    openFormModal({
      title: "Review transfer request",
      fields: `<input type="hidden" name="decision" value="approved">
        <div class="transfer-review">
          <div class="transfer-review-student"><div class="transfer-review-avatar" aria-hidden="true">${escapeHtml((item.studentName || "?").trim().charAt(0).toUpperCase())}</div><div><strong>${escapeHtml(item.studentName)}</strong><span>${escapeHtml(item.username)}</span></div></div>
          <div class="transfer-detail-grid">
            ${detail("Section", escapeHtml(item.sectionName || "—"))}
            ${detail("Request", transferMove(item.fromProgram, item.toProgram))}
            ${detail("Enrolled", escapeHtml(displayDate(item.enrolledDate)))}
            ${detail("Sent", escapeHtml(displayTimestamp(item.createdAt)))}
            ${item.category ? detail("Category", escapeHtml(item.category)) : ""}
          </div>
          <div class="transfer-review-reason"><span>Reason</span><blockquote>${escapeHtml(item.reason)}</blockquote></div>
          <div class="transfer-review-files"><span>Supporting files</span>${item.files?.length ? attachmentLinks(item.files) : `<p class="subtle">No files attached.</p>`}</div>
          ${categoryWarning(item)}
          <label class="field">Remarks for the student (optional)<textarea name="remarks" rows="2" maxlength="300" placeholder="Shown to the student with your decision"></textarea></label>
        </div>`,
      submitLabel: "Approve transfer",
      onOpen(form) {
        form.classList.add("transfer-review-modal");
        const actions = form.querySelector(".modal-actions");
        const reject = document.createElement("button");
        reject.type = "button";
        reject.className = "btn btn-danger";
        reject.textContent = "Reject";
        reject.addEventListener("click", () => {
          form.querySelector("[name=decision]").value = "rejected";
          form.requestSubmit();
        });
        actions.insertBefore(reject, actions.querySelector("button[type=submit]"));
      },
      async onSubmit(values, form) {
        const reject = form.querySelector(".modal-actions .btn-danger");
        if (reject) reject.disabled = true;
        try {
          const approve = values.decision === "approved";
          const result = await request(`/api/program-transfers/${encodeURIComponent(item.id)}`, { method: "PATCH", body: { status: values.decision, remarks: values.remarks } });
          showToast(approve ? `${result.student} moved to ${result.program}.${result.categoryCleared ? ` Category ${result.categoryCleared} removed.` : ""}` : `Transfer for ${result.student} rejected.`);
          refreshNavigationCounts();
          await renderProgramTransferReview(main);
        } catch (failure) {
          form.querySelector("[name=decision]").value = "approved";
          if (reject) reject.disabled = false;
          throw failure;
        }
      }
    });
  }));
}

function downloadBlob(fileName, blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// ---------- Program list ----------

async function renderPrograms(main) {
  const users = await request("/api/users");
  const admin = state.user.role === "admin";
  const students = users.filter((user) => user.role === "student")
    .sort((a, b) => sheetStudentName(a).localeCompare(sheetStudentName(b)));
  const facilitatorsBySection = new Map();
  if (admin) {
    users.filter((user) => user.role === "facilitator" && user.section_name).forEach((user) => {
      facilitatorsBySection.set(user.section_name, [...(facilitatorsBySection.get(user.section_name) || []), user.full_name]);
    });
  } else if (state.user.sectionName) {
    facilitatorsBySection.set(state.user.sectionName, [state.user.fullName]);
  }
  const sectionNames = [...new Set(students.map((student) => student.section_name).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const sessionDay = state.sessionDate || state.today || new Date().toISOString().slice(0, 10);
  const today = !isSaturday(sessionDay) ? saturdayOnOrBefore(sessionDay) : sessionDay;
  main.innerHTML = `${heading("Programs", admin ? "Students in the NSTP programs across all sections. Choose a section and program to view or download." : `Students in the NSTP programs in ${state.user.sectionName || "your section"}.`)}
    <section class="panel"><div class="program-filters">
      <label class="search-field" for="program-section">Section<select id="program-section" ${admin ? "" : "disabled"}>${admin
        ? `<option value="">All sections</option>${sectionNames.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("")}`
        : `<option value="">${escapeHtml(state.user.sectionName || "Your section")}</option>`}</select></label>
      <label class="search-field" for="program-filter">Program<select id="program-filter"><option value="">All programs</option>${programList.map((program) => `<option value="${program}">${program}</option>`).join("")}</select></label>
      <label class="search-field" for="program-category">Category<select id="program-category"><option value="">All categories</option>${studentCategoryList.map((item) => `<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)} (${item.programs.join(", ")})</option>`).join("")}<option value="none">No category</option></select></label>
      <label class="search-field" for="program-search">Search<input id="program-search" type="search" placeholder="Name, email, course, or school ID" autocomplete="off"></label>
      <label class="search-field" for="program-date">Sheet date<input id="program-date" type="date" value="${escapeHtml(today)}" required></label>
    </div>
    <p class="subtle program-sheet-note">The attendance sheet is an Excel file laid out for printing: one tab per section and program with its facilitator, the date, and each student's course, year, program, category, and email. TIME IN and TIME OUT are filled in from the app's records for the sheet date.${admin ? " After the sheet is filled in, import it in <strong>User management → Import students</strong> to update students, assign the facilitator, and record the times." : ""}</p></section>
    <section class="panel"><div class="panel-head"><div><h2 id="program-list-title">Program list</h2><p id="program-list-count"></p></div>
      <div class="panel-actions program-actions">
        ${admin ? `<button class="btn btn-secondary btn-small" id="add-program" type="button">Add program</button>` : ""}
        <button class="btn btn-primary btn-small program-sheet-all" type="button">${icons.download}<span>Download attendance sheet</span></button></div></div>
      <div id="program-list"></div></section>`;
  let filtered = [];
  main.querySelector("#add-program")?.addEventListener("click", () => openFormModal({
    title: "Add program",
    description: "The program will be available for enrollment, session times and transfer requests.",
    fields: `<label class="field">Program code<input name="code" autocomplete="off" required minlength="2" maxlength="12" pattern="[A-Za-z][A-Za-z0-9\\-]{1,11}" placeholder="e.g. CWTS"></label>
      <label class="field">Program name<input name="name" required minlength="2" maxlength="100"></label>`,
    submitLabel: "Add program",
    async onSubmit(values) {
      const added = await request("/api/programs", { method: "POST", body: values });
      setProgramList(await request("/api/programs"));
      await renderPrograms(main);
      const filter = main.querySelector("#program-filter");
      filter.value = added.code;
      filter.dispatchEvent(new Event("change"));
      showToast(`${added.code} added to the program list.`);
    }
  }));
  const programOrder = (student) => Math.max(0, programList.indexOf(student.program || "CWTS"));
  const groupKey = (student) => `${student.section_name || "No section"}|${student.program || "CWTS"}`;
  const groupStudents = (list) => {
    const groups = new Map();
    [...list].sort((a, b) => (a.section_name || "~").localeCompare(b.section_name || "~") || programOrder(a) - programOrder(b) ||
      sheetStudentName(a).localeCompare(sheetStudentName(b))).forEach((student) => {
      const key = groupKey(student);
      if (!groups.has(key)) groups.set(key, { sectionName: student.section_name || "No section", program: student.program || "CWTS", students: [] });
      groups.get(key).students.push(student);
    });
    return [...groups.values()];
  };
  const choice = () => ({
    section: admin ? document.getElementById("program-section").value : "",
    program: document.getElementById("program-filter").value,
    category: document.getElementById("program-category").value
  });
  const draw = () => {
    const { section, program, category } = choice();
    const query = document.getElementById("program-search").value.trim().toLowerCase();
    filtered = students.filter((student) => (!section || student.section_name === section) &&
      (!program || (student.program || "CWTS") === program) &&
      (!category || (category === "none" ? !student.category : student.category === category)) &&
      (!query || `${student.full_name} ${sheetStudentName(student)} ${student.username} ${student.student_number || ""} ${student.course || ""} ${student.category || ""}`.toLowerCase().includes(query)));
    const where = section || (admin ? "All sections" : state.user.sectionName || "Your section");
    const categoryLabel = category === "none" ? "No category" : category;
    document.getElementById("program-list-title").textContent = [program || "All programs", categoryLabel, where].filter(Boolean).join(" · ");
    document.getElementById("program-list-count").textContent = `${program ? `${programFullNames[program]} · ` : ""}${filtered.length} student${filtered.length === 1 ? "" : "s"}`;
    document.getElementById("program-list").innerHTML = filtered.length
      ? `<div class="table-wrap"><table class="program-table"><thead><tr><th>#</th><th>Name</th><th>Program</th><th>Category</th><th>Course</th><th>Year</th><th>Email / username</th><th>School ID</th><th>Section</th></tr></thead><tbody>${groupStudents(filtered).map((group) => `<tr class="program-group-row"><td colspan="9"><strong>${escapeHtml(group.sectionName)}</strong> · <span class="badge">${escapeHtml(group.program)}</span> · ${group.students.length} student${group.students.length === 1 ? "" : "s"}</td></tr>${group.students.map((student, index) => `<tr><td>${index + 1}</td><td class="person">${escapeHtml(sheetStudentName(student))}</td><td><span class="badge">${escapeHtml(student.program || "CWTS")}</span></td><td>${student.category ? `<span class="category-tag">${escapeHtml(student.category)}</span>` : "—"}</td><td>${escapeHtml(student.course || "—")}</td><td>${escapeHtml(student.year_level || "—")}</td><td>${escapeHtml(student.username)}</td><td>${escapeHtml(student.student_number || "—")}</td><td>${escapeHtml(student.section_name || "—")}</td></tr>`).join("")}`).join("")}</tbody></table></div>`
      : `<div class="empty">No ${program || ""} students${query || section || program || category ? " match these choices" : " yet"}.</div>`;
    main.querySelector(".program-sheet-all").disabled = !filtered.length;
  };
  const downloadSheet = async (button) => {
    if (!button || button.disabled) return;
    const { section, program, category } = choice();
    const date = document.getElementById("program-date").value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      showToast("Choose a sheet date first.", "bad");
      return;
    }
    const list = filtered;
    if (!list.length) return;
    const label = button.innerHTML;
    button.disabled = true;
    button.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span>Preparing…`;
    try {
      const attendance = await request(`/api/attendance?date=${encodeURIComponent(date)}`);
      const times = new Map((attendance.students || [])
        .filter((row) => row.attendance !== "voided")
        .map((row) => [row.user_id, { in: row.check_in ? displayTime(row.check_in) : "", out: row.check_out ? displayTime(row.check_out) : "" }]));
      const sheets = groupStudents(list).map((group) => attendanceSheet({
        ...group, facilitators: facilitatorsBySection.get(group.sectionName) || [], date, times
      }));
      const sectionPart = section || (admin ? "" : state.user.sectionName || "");
      const slug = (text) => text && text.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
      const parts = ["attendance-sheet", program ? program.toLowerCase() : "all-programs", slug(category === "none" ? "no-category" : category), slug(sectionPart), date].filter(Boolean);
      downloadBlob(`${parts.join("-")}.xlsx`, buildWorkbook(sheets));
      showToast(`Attendance sheet ready: ${list.length} student${list.length === 1 ? "" : "s"} on ${sheets.length} sheet${sheets.length === 1 ? "" : "s"} (one per section and program).`);
    } catch (error) {
      showToast(errorText(error), "bad");
    } finally {
      button.innerHTML = label;
      button.disabled = false;
    }
  };
  makeSaturdayOnly(document.getElementById("program-date"));
  main.querySelector(".program-sheet-all").addEventListener("click", (event) => downloadSheet(event.currentTarget));
  document.getElementById("program-search").addEventListener("input", draw);
  document.getElementById("program-filter").addEventListener("change", draw);
  document.getElementById("program-category").addEventListener("change", draw);
  if (admin) document.getElementById("program-section").addEventListener("change", draw);
  draw();
}

// ---------- Audit history ----------

async function renderAudit(main) {
  let entries = [];
  let hasMore = false;
  let search = "";
  main.innerHTML = `${heading("Audit history", "Review sign-ins and changes to accounts, sections, attendance, assignments, and archives.")}
    <section class="panel"><div class="panel-head"><div><h2>Activity</h2><p id="audit-count">Loading…</p></div>
      <form id="audit-search-form" class="audit-search"><label class="search-field" for="audit-search">Search<input id="audit-search" type="search" placeholder="Person, action, or details" autocomplete="off"></label><button class="btn btn-secondary btn-small" type="submit">Search</button></form></div>
      <div id="audit-list"></div>
      <div class="toolbar audit-more"><button class="btn btn-secondary btn-small hidden" type="button" id="audit-more">Load older entries</button></div>
    </section>`;
  const list = document.getElementById("audit-list");
  const more = document.getElementById("audit-more");
  const draw = () => {
    document.getElementById("audit-count").textContent = `${entries.length}${hasMore ? "+" : ""} entr${entries.length === 1 ? "y" : "ies"}${search ? ` matching "${search}"` : ""}`;
    list.innerHTML = entries.length
      ? `<div class="table-wrap"><table class="audit-table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead><tbody>${entries.map((entry) => `<tr>
          <td>${escapeHtml(displayTimestamp(entry.created_at))}</td>
          <td class="person">${escapeHtml(entry.actor_name || "Unknown / signed out")}${entry.actor_role ? ` <span class="badge">${escapeHtml(entry.actor_role)}</span>` : ""}</td>
          <td>${escapeHtml(entry.action)}</td><td class="audit-details">${escapeHtml(entry.details || "—")}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty">${search ? "No entries match your search." : "No activity has been recorded yet."}</div>`;
    more.classList.toggle("hidden", !hasMore);
  };
  const load = async (append = false) => {
    const parameters = new URLSearchParams();
    if (search) parameters.set("search", search);
    if (append && entries.length) parameters.set("before", entries[entries.length - 1].id);
    const data = await request(`/api/audit?${parameters}`);
    entries = append ? [...entries, ...data.entries] : data.entries;
    hasMore = data.hasMore;
    draw();
  };
  document.getElementById("audit-search-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    search = document.getElementById("audit-search").value.trim();
    try { await load(); } catch (error) { showToast(errorText(error), "bad"); }
  });
  more.addEventListener("click", async () => {
    more.disabled = true;
    try { await load(true); } catch (error) { showToast(errorText(error), "bad"); }
    more.disabled = false;
  });
  await load();
}

// ---------- User management (admin) ----------

function userFormFields(user, sections) {
  const self = user.id === state.user.id;
  const sectionOptions = `<option value="">No section</option>${sections.map((section) => `<option value="${section.id}" ${section.id === user.section_id ? "selected" : ""}>${escapeHtml(section.name)}</option>`).join("")}`;
  const name = nameParts(user);
  return `<div class="field-row">
      <label class="field">Last name<input name="lastName" required maxlength="80" value="${escapeHtml(name.last)}"></label>
      <label class="field">First name<input name="firstName" required maxlength="80" value="${escapeHtml(name.first)}"></label>
    </div>
    <div class="field-row">
      <label class="field">Middle name (optional)<input name="middleName" maxlength="80" value="${escapeHtml(name.middle)}"></label>
      <label class="field">Suffix (optional)<input name="suffix" maxlength="20" value="${escapeHtml(name.suffix)}"></label>
    </div>
    <div class="field"><label for="edit-user-email">Email / username</label><input id="edit-user-email" name="email" required maxlength="254" value="${escapeHtml(user.username)}"></div>
    <div class="field-row">
      <label class="field">Role<select name="role" data-edit-role ${self ? "disabled" : ""}>${["student", "facilitator", "admin"].map((role) => `<option value="${role}" ${role === user.role ? "selected" : ""}>${role[0].toUpperCase()}${role.slice(1)}</option>`).join("")}</select></label>
      <label class="field" data-edit-student-only>Program<select name="program">${programOptions(user.program || "CWTS")}</select></label>
    </div>
    <div class="field-row" data-edit-student-only>
      <label class="field">Category (optional)<select name="category">${categoryOptions(user.category || "")}</select></label>
      <p class="subtle category-hint">Catechism is under LTS; Socio-cultural and Working student are under CWTS; Sports is under CWTS or ROTC.</p>
    </div>
    <div class="field-row">
      <label class="field" data-edit-section>Section<select name="sectionId">${sectionOptions}</select></label>
      ${user.student_number
        ? `<div class="field school-id-locked" data-edit-student-only><span>School ID number</span><div class="school-id-locked-value" title="Saved ID numbers are protected and cannot be edited or removed.">${icons.lock}<strong>${escapeHtml(user.student_number)}</strong><span class="school-id-locked-note">Locked</span></div></div>`
        : `<label class="field" data-edit-student-only>School ID number (optional)<input name="studentNumber" maxlength="30" value=""><span class="field-hint">Once saved, the ID number cannot be edited or removed.</span></label>`}
    </div>
    <div class="field-row" data-edit-student-only>
      <label class="field">Course (optional)<input name="course" maxlength="30" placeholder="e.g. BSN" value="${escapeHtml(user.course || "")}"></label>
      <label class="field">Year level (optional)<select name="yearLevel"><option value="">Not set</option>${[1, 2, 3, 4, 5, 6].map((year) => `<option value="${year}" ${String(year) === String(user.year_level ?? "") ? "selected" : ""}>Year ${year}</option>`).join("")}</select></label>
    </div>
    ${self ? `<p class="subtle">You cannot change your own role.</p>` : ""}`;
}

function bindUserManagement(main, users, sections, rerender) {
  const find = (id) => users.find((user) => String(user.id) === String(id));
  main.querySelectorAll("[data-edit-user]").forEach((button) => button.addEventListener("click", () => {
    const user = find(button.dataset.editUser);
    if (!user) return;
    openFormModal({
      title: `Edit ${user.full_name}`,
      fields: userFormFields(user, sections),
      submitLabel: "Save changes",
      onOpen(form) {
        const role = form.querySelector("[data-edit-role]");
        const update = () => {
          form.querySelectorAll("[data-edit-student-only]").forEach((field) => field.classList.toggle("hidden", role.value !== "student"));
          form.querySelector("[data-edit-section]").classList.toggle("hidden", role.value === "admin");
          const section = form.elements.sectionId;
          for (const option of section.options) {
            if (!option.value) continue;
            const occupied = users.some((person) => person.role === "facilitator" && person.section_id === Number(option.value));
            const own = user.role === "facilitator" && Number(option.value) === user.section_id;
            option.disabled = role.value === "facilitator" && occupied && !own;
          }
          if (section.selectedOptions[0]?.disabled) section.value = "";
        };
        role.addEventListener("change", update);
        update();
        linkCategoryToProgram(form);
      },
      async onSubmit(values) {
        if (!("role" in values)) values.role = user.role;
        await request(`/api/users/${encodeURIComponent(user.id)}`, { method: "PATCH", body: values });
        showToast(`Saved ${values.firstName.trim()} ${values.lastName.trim()}.`);
        await rerender();
      }
    });
  }));
  main.querySelectorAll("[data-reset-password]").forEach((button) => button.addEventListener("click", () => {
    const user = find(button.dataset.resetPassword);
    if (!user) return;
    openFormModal({
      title: `Reset password for ${user.full_name}`,
      description: user.id === state.user.id
        ? "Choose a new password for your own account."
        : "Choose a new password and give it to the person directly. They will be signed out of every device.",
      fields: `<div class="field"><label for="reset-password-input">New password (at least 10 characters)</label><input id="reset-password-input" name="password" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></div>
        <label class="checkbox-line"><input type="checkbox" data-show-password> Show password</label>`,
      submitLabel: "Reset password",
      onOpen(form) {
        form.querySelector("[data-show-password]").addEventListener("change", (event) => {
          form.querySelector("#reset-password-input").type = event.currentTarget.checked ? "text" : "password";
        });
      },
      async onSubmit(values) {
        await request(`/api/users/${encodeURIComponent(user.id)}/password`, { method: "POST", body: values });
        showToast(`Password reset for ${user.full_name}.`);
      }
    });
  }));
  main.querySelectorAll("[data-delete-user]").forEach((button) => button.addEventListener("click", () => {
    const user = find(button.dataset.deleteUser);
    if (!user) return;
    confirmAction({
      title: "Delete account?",
      message: `<strong>${escapeHtml(user.full_name)}</strong> (${escapeHtml(user.username)}) will be permanently deleted.${user.role === "student" ? " Their attendance records, submissions, and excuse letters are deleted too." : " Assignments they posted are kept."}`,
      confirmLabel: "Delete account",
      async onConfirm() {
        await request(`/api/users/${encodeURIComponent(user.id)}`, { method: "DELETE" });
        showToast(`Deleted ${user.full_name}.`);
        await rerender();
      }
    });
  }));
}

// ---------- Student import (CSV or Excel) ----------

function parseCsvText(text) {
  const source = text.replace(/^﻿/, "");
  const firstLine = source.split(/\r?\n/, 1)[0] || "";
  const delimiter = [",", ";", "\t"].reduce((best, candidate) =>
    firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best, ",");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"' && cell === "") {
      quoted = true;
    } else if (character === delimiter) {
      row.push(cell);
      cell = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

// Reads the first worksheet of an .xlsx file (a ZIP of XML files) using the browser's own decompression.
async function parseXlsx(buffer) {
  return (await parseXlsxSheets(buffer))[0]?.rows || [];
}

async function parseXlsxSheets(buffer, preview = null) {
  // Preview only the first worksheet, with a limit on actual decompressed XML bytes.
  let remaining = preview ? 4 * 1024 * 1024 : Infinity;
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let end = -1;
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 65557); index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) { end = index; break; }
  }
  if (end < 0) throw new Error("This Excel file could not be read. Save it again as .xlsx or .csv.");
  const entries = new Map();
  let offset = view.getUint32(end + 16, true);
  const count = view.getUint16(end + 10, true);
  const decoder = new TextDecoder();
  for (let entry = 0; entry < count; entry += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const size = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    entries.set(name, { method, size, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  const readEntry = async (name) => {
    const entry = entries.get(name);
    if (!entry) return null;
    const start = entry.localOffset + 30 + view.getUint16(entry.localOffset + 26, true) + view.getUint16(entry.localOffset + 28, true);
    const data = bytes.subarray(start, start + entry.size);
    if (entry.method === 0) {
      remaining -= data.length;
      if (remaining < 0) throw new Error("Preview too large");
      return decoder.decode(data);
    }
    if (entry.method !== 8 || typeof DecompressionStream === "undefined") {
      throw new Error("This browser cannot open Excel files. Save the file as .csv and import that instead.");
    }
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    if (!preview) return new Response(stream).text();
    const reader = stream.getReader();
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      remaining -= value.byteLength;
      if (remaining < 0) {
        await reader.cancel();
        throw new Error("Preview too large");
      }
      chunks.push(value);
    }
    return new Blob(chunks).text();
  };
  const xml = (text) => {
    if (/<!DOCTYPE/i.test(text)) throw new Error("Unsupported Excel XML.");
    return new DOMParser().parseFromString(text, "application/xml");
  };
  const workbook = await readEntry("xl/workbook.xml");
  if (!workbook) throw new Error("This is not an Excel .xlsx file. Save it as .xlsx or .csv.");
  const relations = await readEntry("xl/_rels/workbook.xml.rels");
  const relationTargets = new Map(relations
    ? [...xml(relations).getElementsByTagName("Relationship")].map((item) => [item.getAttribute("Id"), item.getAttribute("Target")])
    : []);
  const sheetEntries = [...xml(workbook).getElementsByTagName("sheet")].map((element, index) => {
    const relationId = element.getAttribute("r:id") ||
      element.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    const target = relationTargets.get(relationId);
    const path = target ? (target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`) : `xl/worksheets/sheet${index + 1}.xml`;
    return { name: element.getAttribute("name") || `Sheet ${index + 1}`, path };
  });
  const sharedText = await readEntry("xl/sharedStrings.xml");
  const shared = sharedText
    ? [...xml(sharedText).getElementsByTagName("si")].map((item) => [...item.getElementsByTagName("t")].map((part) => part.textContent).join(""))
    : [];
  const columnIndex = (reference) => {
    const letters = (reference.match(/^[A-Z]+/) || ["A"])[0];
    return [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  };
  const readRows = (sheet) => [...xml(sheet).getElementsByTagName("row")].slice(0, preview?.maxRows).map((rowElement) => {
    const row = [];
    [...rowElement.getElementsByTagName("c")].forEach((cellElement, position) => {
      const reference = cellElement.getAttribute("r");
      const column = reference ? columnIndex(reference) : position;
      if (column < 0 || column >= (preview?.maxColumns ?? 16384)) return;
      const type = cellElement.getAttribute("t");
      const value = cellElement.getElementsByTagName("v")[0]?.textContent ?? "";
      row[column] = type === "s" ? shared[Number(value)] ?? ""
        : type === "inlineStr" ? [...cellElement.getElementsByTagName("t")].map((part) => part.textContent).join("")
          : type === "b" ? (value === "1" ? "TRUE" : "FALSE")
            : value;
    });
    return Array.from(row, (cell) => cell ?? "");
  });
  const sheets = [];
  for (const entry of sheetEntries.length ? sheetEntries : [{ name: "Sheet 1", path: "xl/worksheets/sheet1.xml" }]) {
    const text = await readEntry(entry.path);
    if (text) sheets.push({ name: entry.name, rows: readRows(text) });
    if (preview) break;
  }
  if (!sheets.length) throw new Error("The first worksheet could not be found in this Excel file.");
  return sheets;
}

// ---------- Reading attendance sheets back in ----------

const sheetMonths = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];

function sheetDateFromText(text) {
  const match = String(text).toUpperCase().match(/\b(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\s+(\d{1,2}),?\s+(\d{4})\b/);
  if (!match) return "";
  return `${match[3]}-${String(sheetMonths.indexOf(match[1]) + 1).padStart(2, "0")}-${match[2].padStart(2, "0")}`;
}

// A time typed into Excel is stored as a fraction of a day (0.5 = 12:00 PM). It is sent as a
// 24-hour time, so "1:15" typed without AM/PM is read as afternoon, like the same text would be.
function sheetCellTime(value) {
  const text = String(value ?? "").trim();
  const number = Number(text);
  if (text && /^[\d.eE+-]+$/.test(text) && Number.isFinite(number) && number >= 0 && number < 1) {
    const minutes = Math.round(number * 24 * 60) % (24 * 60);
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
  }
  return text;
}

// Finds blocks laid out like the printable attendance sheet: a heading row with
// "… FACILITATOR (NAME)" and TIME IN / TIME OUT, a date line, then numbered student rows.
function attendanceSheetsFromWorkbook(workbook) {
  const blocks = [];
  for (const sheet of workbook) {
    let block = null;
    sheet.rows.forEach((row, index) => {
      const cells = row.map((cell) => String(cell ?? "").trim());
      const headingCell = cells.find((cell) => /\bFACILITATOR\b/i.test(cell));
      const timeInColumn = cells.findIndex((cell) => /^TIME\s*IN$/i.test(cell));
      if (headingCell && timeInColumn >= 0) {
        const match = headingCell.match(/^(.*?)\s*FACILITATORS?\s*[:(]?\s*(.*?)\)?\s*$/i);
        const timeOutColumn = cells.findIndex((cell) => /^TIME\s*OUT$/i.test(cell));
        block = {
          tab: sheet.name,
          section: (match?.[1] || "").replace(/[-–:]\s*$/, "").trim(),
          facilitators: (match?.[2] || "").split(/\s*(?:\/|&|;)\s*/).map((name) => name.trim()).filter(Boolean),
          date: "",
          timeInColumn,
          timeOutColumn: timeOutColumn >= 0 ? timeOutColumn : timeInColumn + 1,
          rows: []
        };
        blocks.push(block);
        return;
      }
      if (!block) return;
      if (!block.date && !block.rows.length) {
        const date = cells.map(sheetDateFromText).find(Boolean);
        if (date) { block.date = date; return; }
      }
      const name = cells[1] || "";
      const middle = cells.slice(2, block.timeInColumn);
      const emailIndex = middle.findIndex((cell) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cell));
      const email = emailIndex >= 0 ? middle[emailIndex] : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name) ? name : "";
      if (!name && !email) return;
      const extra = emailIndex >= 0 ? middle.filter((_, position) => position !== emailIndex) : middle;
      block.rows.push({
        line: index + 1,
        name,
        course: extra[0] || "",
        yearLevel: extra[1] || "",
        program: extra[2] || "",
        category: extra[3] || "",
        email,
        timeIn: sheetCellTime(row[block.timeInColumn]),
        timeOut: sheetCellTime(row[block.timeOutColumn])
      });
    });
  }
  return blocks.map(({ timeInColumn, timeOutColumn, ...block }) => block);
}

const importColumnNames = {
  lastName: ["lastname", "surname", "familyname", "last"],
  firstName: ["firstname", "givenname", "first"],
  middleName: ["middlename", "middleinitial", "mi", "middle"],
  suffix: ["suffix", "extension", "ext", "nameextension", "extname"],
  fullName: ["name", "fullname", "studentname", "completename"],
  email: ["email", "institutionalemail", "emailaddress", "schoolemail", "username", "institutionalemailaddress"],
  program: ["program", "nstpprogram", "component", "nstpcomponent", "programcomponent"],
  category: ["category", "studentcategory", "group", "track", "type", "studenttype"],
  section: ["section", "sectionname", "class", "block"],
  studentNumber: ["schoolid", "schoolidnumber", "studentnumber", "studentid", "studentidnumber", "idnumber", "idno", "id"],
  course: ["course", "degree", "degreeprogram", "courseprogram", "coursecode"],
  yearLevel: ["year", "yearlevel", "yr", "yrlevel", "level", "yearlvl"],
  password: ["password", "initialpassword", "temporarypassword"]
};

function studentRowsFromTable(table) {
  const nonEmpty = table.filter((row) => row.some((cell) => String(cell).trim()));
  if (nonEmpty.length < 2) throw new Error("The file needs a header row and at least one student row.");
  const headerIndex = table.indexOf(nonEmpty[0]);
  const headers = nonEmpty[0].map((cell) => String(cell).toLowerCase().replace(/[^a-z0-9]/g, ""));
  const columns = {};
  for (const [field, names] of Object.entries(importColumnNames)) {
    const index = headers.findIndex((header) => names.includes(header));
    if (index >= 0) columns[field] = index;
  }
  const hasSplitName = columns.lastName !== undefined && columns.firstName !== undefined;
  if (!hasSplitName && columns.fullName === undefined) {
    throw new Error("The file needs Last name and First name columns (or one Name column written as \"Last, First Middle\").");
  }
  if (columns.email === undefined) throw new Error("The file needs an Email column with each student's email.");
  const value = (row, field) => columns[field] === undefined ? "" : String(row[columns[field]] ?? "").trim();
  const students = [];
  table.forEach((row, index) => {
    if (index <= headerIndex || !row.some((cell) => String(cell).trim())) return;
    let lastName = value(row, "lastName");
    let firstName = value(row, "firstName");
    let middleName = value(row, "middleName");
    if (!hasSplitName) {
      const name = value(row, "fullName").replace(/\s+/g, " ");
      if (name.includes(",")) {
        lastName = name.slice(0, name.indexOf(",")).trim();
        firstName = name.slice(name.indexOf(",") + 1).trim();
      } else {
        const words = name.split(" ");
        lastName = words.length > 1 ? words.pop() : "";
        firstName = words.join(" ");
      }
    }
    students.push({
      line: index + 1,
      lastName,
      firstName,
      middleName,
      suffix: value(row, "suffix"),
      email: value(row, "email"),
      program: value(row, "program"),
      category: value(row, "category"),
      section: value(row, "section"),
      studentNumber: value(row, "studentNumber"),
      course: value(row, "course"),
      yearLevel: value(row, "yearLevel"),
      password: value(row, "password")
    });
  });
  return { students, columns: Object.keys(columns) };
}

async function readStudentFile(file) {
  const name = file.name.toLowerCase();
  if (!file.size) throw new Error("The selected file is empty. Select a completed CSV or Excel sheet.");
  if (!/\.(xlsx?|csv)$/.test(name)) throw new Error("Invalid file. Select a .csv or .xlsx student list.");
  if (name.endsWith(".xls")) throw new Error("Old .xls files are not supported. In Excel, use Save As and choose .xlsx or .csv.");
  if (file.size > 5 * 1024 * 1024) throw new Error("The file is larger than 5 MB. Split it into smaller files.");
  if (name.endsWith(".xlsx")) {
    let workbook;
    try {
      workbook = await parseXlsxSheets(await file.arrayBuffer());
      if (!workbook.length) throw new Error();
    } catch {
      throw new Error("This Excel file could not be read. Save it as an unprotected .xlsx or .csv and try again.");
    }
    const sheets = attendanceSheetsFromWorkbook(workbook);
    if (sheets.length) return { sheets };
    return studentRowsFromTable(workbook[0].rows);
  }
  const text = await file.text();
  if (text.includes("\u0000") || text.startsWith("PK\u0003") || text.startsWith("%PDF-")) {
    throw new Error("This file is not a CSV. Export the sheet as CSV UTF-8 and try again.");
  }
  return studentRowsFromTable(parseCsvText(text));
}

// Columns of the "Type in a table" grid in Import students (the template's order, without Password).
const importGridFields = [
  { key: "lastName", label: "Last name *" },
  { key: "firstName", label: "First name *" },
  { key: "middleName", label: "Middle name" },
  { key: "suffix", label: "Suffix" },
  { key: "email", label: "Email *" },
  { key: "program", label: "Program", options: programList },
  { key: "category", label: "Category", options: studentCategoryNames },
  { key: "section", label: "Section", options: [] },
  { key: "studentNumber", label: "School ID" },
  { key: "course", label: "Course" },
  { key: "yearLevel", label: "Year", options: ["1", "2", "3", "4", "5", "6"] }
];

// ---------- Student import template (Excel) ----------
// A ready-to-fill workbook: "Students" (the sheet that is imported, with drop-down lists),
// "How to fill in", "Example", and a hidden "Lists" sheet that feeds the drop-downs.
const importTemplateColumns = [
  { title: "Last name *", width: 18, prompt: "Required. Family name, e.g. Dela Cruz." },
  { title: "First name *", width: 18, prompt: "Required. Given name(s), e.g. Juan Miguel." },
  { title: "Middle name", width: 16, prompt: "Optional. Full middle name or initial." },
  { title: "Suffix", width: 9, prompt: "Optional. e.g. Jr., Sr., III." },
  { title: "Email *", width: 30, prompt: "Required. The student's institutional email. It becomes their sign-in." },
  { title: "Program", width: 11, prompt: "Choose CWTS, LTS, or ROTC. Empty uses the program chosen on the import screen." },
  { title: "Category", width: 17, prompt: "Optional. Sports (CWTS or ROTC), Catechism (LTS), Socio-cultural or Working student (CWTS)." },
  { title: "Section", width: 18, prompt: "Choose the section. Empty uses the section chosen on the import screen." },
  { title: "School ID", width: 14, prompt: "Optional. The number under the ID card barcode. Cannot be changed after it is saved." },
  { title: "Course", width: 12, prompt: "Optional. e.g. BSN, BSED-MATH." },
  { title: "Year", width: 7, prompt: "Optional. Year level 1 to 6." },
  { title: "Password", width: 16, prompt: "Optional. Leave empty and a password is generated for you to download after the import." }
];

function buildImportTemplate(sections) {
  const blankRows = 300;
  const lastRow = blankRows + 1;
  const sectionNames = sections.map((section) => section.name);
  const cell = (ref, value, style) => value === "" || value === undefined
    ? `<c r="${ref}" s="${style}"/>`
    : `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
  const row = (index, values, style, height) => `<row r="${index}"${height ? ` ht="${height}" customHeight="1"` : ""}>${values.map((value, column) => cell(`${columnLetter(column)}${index}`, value, typeof style === "function" ? style(column) : style)).join("")}</row>`;
  const cols = (widths) => `<cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>`;
  const sheet = (body, { frozen = 0, widths, extra = "", tab = "" } = {}) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
${tab ? `<sheetPr><tabColor rgb="${tab}"/></sheetPr>` : ""}<sheetViews><sheetView workbookViewId="0"${frozen ? "" : ""}>${frozen ? `<pane ySplit="${frozen}" topLeftCell="A${frozen + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>` : ""}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="18"/>${cols(widths)}<sheetData>${body}</sheetData>${extra}
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="landscape"/>
</worksheet>`;
  const headerStyle = (column) => importTemplateColumns[column].title.endsWith("*") ? 1 : 2;
  const titles = importTemplateColumns.map((column) => column.title);
  // Students: header, then empty bordered rows to type in.
  const studentRows = [row(1, titles, headerStyle, 32)];
  for (let index = 2; index <= lastRow; index += 1) studentRows.push(row(index, titles.map(() => ""), 3));
  const listFormula = (values) => `"${values.join(",")}"`;
  const validation = (column, rule, title) => {
    const range = `${column}2:${column}${lastRow}`;
    const meta = importTemplateColumns[column.charCodeAt(0) - 65];
    return `<dataValidation ${rule} allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="${xmlText(title)}" error="${xmlText(meta.prompt)}" promptTitle="${xmlText(meta.title.replace(" *", ""))}" prompt="${xmlText(meta.prompt)}" sqref="${range}">`;
  };
  const prompts = ["A", "B", "C", "D", "I", "J", "L"].map((column) => {
    const meta = importTemplateColumns[column.charCodeAt(0) - 65];
    return `<dataValidation allowBlank="1" showInputMessage="1" promptTitle="${xmlText(meta.title.replace(" *", ""))}" prompt="${xmlText(meta.prompt)}" sqref="${column}2:${column}${lastRow}"/>`;
  });
  const validations = [
    ...prompts,
    `${validation("E", 'type="custom"', "Check the email")}<formula1>ISNUMBER(SEARCH("@",E2))</formula1></dataValidation>`,
    `${validation("F", 'type="list"', "Choose a program")}<formula1>${xmlText(listFormula(programList))}</formula1></dataValidation>`,
    `${validation("G", 'type="list"', "Choose a category")}<formula1>${xmlText(listFormula(studentCategoryNames))}</formula1></dataValidation>`,
    ...(sectionNames.length ? [`${validation("H", 'type="list"', "Choose a section")}<formula1>Lists!$A$2:$A$${sectionNames.length + 1}</formula1></dataValidation>`] : []),
    `${validation("K", 'type="whole" operator="between"', "Year level")}<formula1>1</formula1><formula2>6</formula2></dataValidation>`
  ];
  const studentsSheet = sheet(studentRows.join(""), {
    frozen: 1,
    widths: importTemplateColumns.map((column) => column.width),
    tab: "FF1F5C43",
    extra: `<autoFilter ref="A1:L1"/><dataValidations count="${validations.length}">${validations.join("")}</dataValidations>`
  });
  // How to fill in.
  const steps = [
    ["NSTP Attendance — Student import template", 4],
    ["", 0],
    ["How to use this template", 5],
    ["1. Type one student per row in the Students sheet (the first tab). Do not change or move the green heading row.", 7],
    ["2. Last name, First name, and Email are required (marked *). Everything else is optional.", 7],
    ["3. Program, Category, Section, and Year have drop-down lists: click the cell and choose from the arrow.", 7],
    ["4. Empty Program or Section: the import screen lets you choose one for those rows.", 7],
    ["5. Leave Password empty to have one generated. After the import, download the password list and give each student theirs privately.", 7],
    ["6. Save the file as .xlsx (Excel Workbook). In NSTP Attendance open User management → Import students and choose the file.", 7],
    ["7. Check the preview: rows with problems are shown in red and are not imported until fixed. Nothing is saved until you press Import.", 7],
    ["", 0],
    ["Rules", 5],
    [`Program: ${programList.join(", ")}.`, 7],
    [`Category: ${studentCategoryList.map((item) => `${item.name} (${item.programs.join(" or ")})`).join("; ")}.`, 7],
    ["Email: each student needs a different email. A student whose email already has an account is skipped, not changed.", 7],
    ["School ID: the number under the barcode on the school ID card. Each number belongs to one student and cannot be edited once saved.", 7],
    ["Year: a whole number from 1 to 6.", 7],
    [`Sections when this template was downloaded: ${sectionNames.length ? sectionNames.join(", ") : "none yet"}.`, 7],
    ["", 0],
    ["See the Example tab for filled-in rows. Up to 1,000 students per file.", 6]
  ];
  const howSheet = sheet(steps.map(([text, style], index) => text ? row(index + 1, [text], style, style === 4 ? 26 : style === 7 ? 30 : undefined) : `<row r="${index + 1}"/>`).join(""), { widths: [120], tab: "FFB7791F" });
  // Example.
  const exampleSection = sectionNames[0] || "SECTION A";
  const examples = [
    ["Dela Cruz", "Juan", "Santos", "Jr.", "juan.delacruz@school.edu", "CWTS", "Working student", exampleSection, "2023660", "BSN", "1", ""],
    ["Reyes", "Maria", "", "", "maria.reyes@school.edu", "LTS", "Catechism", exampleSection, "2023661", "BSCE", "1", ""],
    ["Santos", "Paolo", "Garcia", "", "paolo.santos@school.edu", "ROTC", "Sports", exampleSection, "2023662", "BSCRIM", "1", ""],
    ["Lim", "Angela", "", "", "angela.lim@school.edu", "CWTS", "", exampleSection, "", "BSED", "2", ""]
  ];
  const exampleSheet = sheet([row(1, titles, headerStyle, 32), ...examples.map((values, index) => row(index + 2, values, 8))].join(""), {
    frozen: 1, widths: importTemplateColumns.map((column) => column.width), tab: "FF8A9A92"
  });
  // Lists (hidden): sections for the Section drop-down.
  const listsSheet = sheet([row(1, ["Sections"], 5), ...sectionNames.map((name, index) => row(index + 2, [name], 0))].join(""), { widths: [30] });
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="16"/><color rgb="FF1F5C43"/><name val="Calibri"/></font><font><b/><sz val="12"/><color rgb="FF1F5C43"/><name val="Calibri"/></font><font><i/><sz val="11"/><color rgb="FF5F6B65"/><name val="Calibri"/></font></fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F5C43"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF4E8A6C"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF4F8F5"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFC9D3CD"/></left><right style="thin"><color rgb="FFC9D3CD"/></right><top style="thin"><color rgb="FFC9D3CD"/></top><bottom style="thin"><color rgb="FFC9D3CD"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="49" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="49" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
  const sheetNames = ["Students", "How to fill in", "Example", "Lists"];
  return zipFiles([
    { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheetNames.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>` },
    { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheetNames.map((name, index) => `<sheet name="${name}" sheetId="${index + 1}"${name === "Lists" ? ' state="hidden"' : ""} r:id="rId${index + 1}"/>`).join("")}</sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Students!$A$1:$L$1</definedName></definedNames></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetNames.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join("")}<Relationship Id="rId${sheetNames.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/styles.xml", data: styles },
    { name: "xl/worksheets/sheet1.xml", data: studentsSheet },
    { name: "xl/worksheets/sheet2.xml", data: howSheet },
    { name: "xl/worksheets/sheet3.xml", data: exampleSheet },
    { name: "xl/worksheets/sheet4.xml", data: listsSheet }
  ]);
}

function openStudentImport(sections, onDone) {
  const root = document.createElement("div");
  root.className = "modal-backdrop";
  root.innerHTML = `<section class="modal form-modal import-modal" role="dialog" aria-modal="true" aria-labelledby="import-title">
    <div class="student-report-modal-head"><div><h2 id="import-title">Import students</h2><p class="subtle form-modal-description">Add many student accounts at once from an Excel (.xlsx) or CSV file. Nothing is saved until you review the preview and select Import.</p></div><button class="btn btn-secondary btn-small" type="button" data-close-import>Close</button></div>
    <div class="import-tabs" role="tablist" aria-label="How to add students">
      <button type="button" role="tab" class="import-tab is-active" aria-selected="true" data-import-mode="file">Upload a file</button>
      <button type="button" role="tab" class="import-tab" aria-selected="false" data-import-mode="type">Type in a table</button>
    </div>
    <div data-import-panel="file">
    <div class="import-template-card">
      <span class="import-template-icon" aria-hidden="true">${icons.download}</span>
      <div class="import-template-text"><strong>1. Download the template</strong><p>An Excel file with the right columns, drop-down lists for program, category, section, and year, a How to fill in tab, and an Example tab. Fill in the Students tab, save, then choose the file below.</p></div>
      <div class="import-template-actions"><button class="btn btn-primary btn-small" type="button" data-import-template>${icons.download}<span>Download Excel template</span></button><button class="link-button import-csv-link" type="button" data-import-template-csv>CSV version</button></div>
    </div>
    <details class="import-help"><summary>Which columns does the file need?</summary>
      <p><strong>Required:</strong> Last name, First name, Email (institutional). <strong>Optional:</strong> Middle name, Suffix, Program (${programList.join(", ")}), Category (Sports, Catechism, Socio-cultural, or Working student), Section, School ID, Course (e.g. BSN), Year (1–6), Password. A category sets its own program: Catechism is LTS; Socio-cultural and Working student are CWTS. Sports is for CWTS or ROTC only.</p>
      <p>The first row must be the column names. A single <em>Name</em> column written as "Last, First Middle" also works. Students without a Password get one generated, which you can download after the import. Existing accounts (same email) are skipped, not changed.</p>
      <p><strong>Attendance sheets</strong> downloaded from <em>Programs</em> can be imported too, after they are filled in. Each tab is read as one section: students are matched by email or name and their course, year, and program updated; new names with an email become student accounts; the facilitator named in the heading is assigned to the section; and TIME IN / TIME OUT are recorded for the sheet date. Times already in the app are kept.</p>
    </details>
    <div class="field-row" data-import-file-row>
      <label class="field">2. Choose the filled-in file or an attendance sheet (.xlsx or .csv)<input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-import-file></label>
    </div>
    </div>
    <div data-import-panel="type" hidden>
      <p class="subtle import-grid-help">Type one student per row. Required: <strong>Last name, First name, Email</strong>. You can also copy rows from Excel (same column order as the template) and paste them into any cell. Passwords are generated and can be downloaded after the import.</p>
      <div class="table-wrap import-grid-wrap"><table class="import-grid"><thead><tr><th>#</th>${importGridFields.map((field) => `<th>${escapeHtml(field.label)}</th>`).join("")}<th><span class="sr-only">Remove</span></th></tr></thead><tbody data-import-grid></tbody></table></div>
      <div class="import-grid-actions"><button class="btn btn-secondary btn-small" type="button" data-grid-add>Add 5 rows</button><button class="btn btn-secondary btn-small" type="button" data-grid-clear>Clear all</button><span class="subtle" data-grid-count></span><button class="btn btn-primary" type="button" data-grid-check>Check rows</button></div>
    </div>
    <div class="field-row">
      <label class="field" data-import-section-field>Section for rows without one<select data-import-section><option value="">None: use the Section in each row</option>${sections.map((section) => `<option value="${escapeHtml(section.name)}">${escapeHtml(section.name)}</option>`).join("")}</select></label>
    </div>
      <label class="field"><span data-import-program-label>Program for rows without one</span><select data-import-program>${programOptions()}</select></label>
    </div>
    <div class="field-row">
      <label class="checkbox-line import-create-sections"><input type="checkbox" data-import-create-sections> Create sections from the file that do not exist yet</label>
    </div>
    <div class="form-error" role="alert" data-import-error></div>
    <div data-import-preview></div>
  </section>`;
  document.body.appendChild(root);
  let students = [];
  let sheets = [];
  let finished = false;
  const errorBox = root.querySelector("[data-import-error]");
  const preview = root.querySelector("[data-import-preview]");
  const previousFocus = document.activeElement;
  const close = () => {
    root.remove();
    document.removeEventListener("keydown", handleKeydown);
    if (finished) onDone();
    else if (previousFocus?.isConnected) previousFocus.focus();
  };
  const handleKeydown = (event) => {
    if (event.key === "Escape") close();
  };
  document.addEventListener("keydown", handleKeydown);
  root.addEventListener("click", (event) => {
    if (event.target === root || event.target.closest("[data-close-import]")) close();
  });
  root.querySelector("[data-import-template]").addEventListener("click", () => {
    downloadBlob("NSTP-student-import-template.xlsx", buildImportTemplate(sections));
    showToast("Template downloaded. Fill in the Students tab, save it, then choose it here.");
  });
  root.querySelector("[data-import-template-csv]").addEventListener("click", () => downloadCsv("student-import-template.csv", [
    ["Last name", "First name", "Middle name", "Suffix", "Email", "Program", "Category", "Section", "School ID", "Course", "Year", "Password"],
    ["Dela Cruz", "Juan", "Santos", "Jr.", "juan.delacruz@school.edu", "CWTS", "Working student", sections[0]?.name || "Section A", "2023660", "BSN", "1", ""],
    ["Reyes", "Maria", "", "", "maria.reyes@school.edu", "LTS", "Catechism", sections[0]?.name || "Section A", "2023661", "BSCE", "1", ""],
    ["Santos", "Paolo", "", "", "paolo.santos@school.edu", "ROTC", "", sections[0]?.name || "Section A", "2023662", "BSCRIM", "1", ""],
    ["Lim", "Angela", "", "", "angela.lim@school.edu", "CWTS", "Sports", sections[0]?.name || "Section A", "2023663", "BSED", "2", ""]
  ]));
  const options = () => ({
    defaultSection: root.querySelector("[data-import-section]").value,
    defaultProgram: root.querySelector("[data-import-program]").value,
    createSections: root.querySelector("[data-import-create-sections]").checked
  });
  const statusBadge = (item) => {
    const labels = { ready: ["Ready", "submitted"], created: ["Created", "submitted"], skipped: ["Skipped", "not-yet"], error: ["Problem", "absent"] };
    const [label, tone] = labels[item.status] || [item.status, ""];
    return `<span class="badge ${tone}">${label}</span>${item.newSection && item.status !== "error" ? ` <span class="badge late">New section</span>` : ""}`;
  };
  const resultTable = (results, showPasswords) => `<div class="table-wrap import-table"><table><thead><tr><th>Row</th><th>Name</th><th>Email</th><th>Program / category</th><th>Section</th><th>School ID</th><th>Course / year</th><th>Status</th>${showPasswords ? "<th>Password</th>" : ""}</tr></thead><tbody>${results.map((item) => `<tr>
      <td>${item.line}</td><td class="person">${escapeHtml(item.fullName || "—")}</td><td>${escapeHtml(item.email || "—")}</td><td>${escapeHtml([item.program, item.category].filter(Boolean).join(" · ") || "—")}</td><td>${escapeHtml(item.section || "—")}</td><td>${escapeHtml(item.studentNumber || "—")}</td><td>${escapeHtml([item.course, item.yearLevel ? `Year ${item.yearLevel}` : ""].filter(Boolean).join(" · ") || "—")}</td>
      <td>${statusBadge(item)}${item.message ? `<div class="small-note">${escapeHtml(item.message)}</div>` : ""}</td>
      ${showPasswords ? `<td class="file-name">${item.generatedPassword ? `<code>${escapeHtml(item.generatedPassword)}</code>` : item.status === "created" ? "From file" : "—"}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
  const setSheetMode = (on) => {
    root.querySelector("[data-import-section-field]").classList.toggle("hidden", on);
    root.querySelector("[data-import-program-label]").textContent = on ? "Program for new students without one" : "Program for rows without one";
  };
  const sheetStatus = (row) => {
    const labels = { matched: ["Update", "submitted"], updated: ["Updated", "submitted"], unchanged: ["No change", "not-yet"], new: ["New student", "late"], created: ["Created", "submitted"], problem: ["Problem", "absent"] };
    const [label, tone] = labels[row.status] || [row.status, ""];
    return `<span class="badge ${tone}">${label}</span>`;
  };
  const facilitatorLine = (sheet) => {
    const items = sheet.facilitator?.items || [];
    if (!items.length) return `<span class="subtle">${sheet.facilitator?.names?.length ? "" : "No facilitator named in the heading."}</span>`;
    return items.map((item) => `<span class="badge ${item.status === "problem" ? "absent" : item.status === "same" ? "not-yet" : "submitted"}">${escapeHtml(item.name)}</span> <span class="small-note">${escapeHtml(item.status === "assigned" ? "Assigned to this section." : item.message)}</span>`).join("<br>");
  };
  const sheetTables = (data, showPasswords) => data.sheets.map((sheet) => `<section class="sheet-import-block">
      <div class="sheet-import-head"><div><h3>${escapeHtml(sheet.section || sheet.tab || "Sheet")}${sheet.sectionStatus === "new" ? ` <span class="badge late">New section</span>` : ""}</h3>
        <p class="subtle">Tab "${escapeHtml(sheet.tab)}" · ${sheet.date ? escapeHtml(displayDate(sheet.date)) : "no date"} · ${sheet.rows.length} row${sheet.rows.length === 1 ? "" : "s"}</p></div>
        <div class="sheet-import-facilitator"><span class="small-note">Facilitator</span><div>${facilitatorLine(sheet)}</div></div></div>
      ${sheet.problems.length ? `<div class="form-error">${sheet.problems.map(escapeHtml).join("<br>")}</div>` : ""}
      ${sheet.rows.length ? `<div class="table-wrap import-table"><table><thead><tr><th>Row</th><th>Name</th><th>Email</th><th>Status</th><th>Changes</th><th>Attendance</th>${showPasswords ? "<th>Password</th>" : ""}</tr></thead><tbody>${sheet.rows.map((row) => `<tr>
        <td>${row.line ?? "—"}</td><td class="person">${escapeHtml(row.name || "—")}</td><td>${escapeHtml(row.email || "—")}</td>
        <td>${sheetStatus(row)}${row.message ? `<div class="small-note">${escapeHtml(row.message)}</div>` : ""}</td>
        <td>${escapeHtml(row.changes.join("; ") || "—")}</td><td>${escapeHtml(row.attendance || "—")}</td>
        ${showPasswords ? `<td class="file-name">${row.generatedPassword ? `<code>${escapeHtml(row.generatedPassword)}</code>` : "—"}</td>` : ""}</tr>`).join("")}</tbody></table></div>` : ""}
    </section>`).join("");
  const sheetSummary = (summary) => `<div class="import-summary"><span class="badge submitted">${summary.matched} to update</span><span class="badge late">${summary.created} new</span><span class="badge not-yet">${summary.unchanged} no change</span><span class="badge submitted">${summary.attendance} with times</span><span class="badge submitted">${summary.facilitators} facilitator${summary.facilitators === 1 ? "" : "s"} to assign</span><span class="badge absent">${summary.problems} with problems</span>${summary.newSections.length ? `<span class="badge late">${summary.newSections.length} new section${summary.newSections.length === 1 ? "" : "s"}</span>` : ""}</div>`;
  const runSheetPreview = async () => {
    preview.innerHTML = `<div class="loading">Checking ${sheets.length} sheet${sheets.length === 1 ? "" : "s"}…</div>`;
    try {
      const data = await request("/api/attendance-sheets/import", { method: "POST", body: { sheets, dryRun: true, ...options() } });
      const { matched, created, attendance, facilitators, newSections } = data.summary;
      const work = matched + created + attendance + facilitators + newSections.length;
      preview.innerHTML = `<p class="subtle">Attendance sheet${sheets.length === 1 ? "" : "s"} found. Review the changes below; nothing is saved until you select Import.</p>
        ${sheetSummary(data.summary)}${sheetTables(data, false)}
        <div class="modal-actions import-actions"><button class="btn btn-primary" type="button" data-import-run ${work ? "" : "disabled"}>${work ? "Import attendance sheet" + (sheets.length === 1 ? "" : "s") : "Nothing to import"}</button></div>`;
      preview.querySelector("[data-import-run]").addEventListener("click", runSheetImport);
    } catch (error) {
      preview.innerHTML = "";
      errorBox.textContent = errorText(error);
    }
  };
  const runSheetImport = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span>Importing…`;
    errorBox.textContent = "";
    try {
      const data = await request("/api/attendance-sheets/import", { method: "POST", body: { sheets, dryRun: false, ...options() } });
      finished = true;
      const generated = data.sheets.flatMap((sheet) => sheet.rows.filter((row) => row.generatedPassword).map((row) => ({ ...row, section: sheet.section })));
      const { matched, created, attendance, facilitators, problems } = data.summary;
      root.querySelectorAll(".field-row, .import-help, .import-tabs, [data-import-panel]").forEach((element) => element.classList.add("hidden"));
      preview.innerHTML = `<div class="import-done"><strong>Attendance sheet import finished.</strong> ${matched} student${matched === 1 ? "" : "s"} updated, ${created} created, ${attendance} with times recorded, ${facilitators} facilitator${facilitators === 1 ? "" : "s"} assigned.${problems ? ` ${problems} row${problems === 1 ? "" : "s"} with problems ${problems === 1 ? "was" : "were"} left out.` : ""}</div>
        ${generated.length ? `<p class="subtle">${generated.length} new student${generated.length === 1 ? "" : "s"} received a generated password. Download the list now and share each password privately: it is not shown again.</p><button class="btn btn-primary btn-small" type="button" data-import-passwords>Download passwords (CSV)</button>` : ""}
        ${sheetTables(data, generated.length > 0)}
        <div class="modal-actions import-actions"><button class="btn btn-secondary" type="button" data-close-import>Done</button></div>`;
      preview.querySelector("[data-import-passwords]")?.addEventListener("click", () => downloadCsv("imported-student-passwords.csv", [
        ["Name", "Email", "Section", "Password"],
        ...generated.map((row) => [row.name, row.email, row.section, row.generatedPassword])
      ]));
      showToast("Attendance sheet imported.");
    } catch (error) {
      errorBox.textContent = errorText(error);
      button.disabled = false;
      button.textContent = "Try the import again";
    }
  };
  const runPreview = async () => {
    errorBox.textContent = "";
    if (sheets.length) return runSheetPreview();
    if (!students.length) return;
    preview.innerHTML = `<div class="loading">Checking ${students.length} row${students.length === 1 ? "" : "s"}…</div>`;
    try {
      const data = await request("/api/users/import", { method: "POST", body: { students, dryRun: true, ...options() } });
      const { ready, skipped, errors, newSections } = data.summary;
      preview.innerHTML = `<div class="import-summary"><span class="badge submitted">${ready} ready</span><span class="badge not-yet">${skipped} already exist</span><span class="badge absent">${errors} with problems</span>${newSections.length ? `<span class="badge late">${newSections.length} new section${newSections.length === 1 ? "" : "s"}</span>` : ""}</div>
        ${errors ? `<p class="subtle">Rows with problems are left out. Fix them in the file and choose it again, or import the ready rows now.</p>` : ""}
        ${resultTable(data.results, false)}
        <div class="modal-actions import-actions"><button class="btn btn-primary" type="button" data-import-run ${ready ? "" : "disabled"}>Import ${ready} student${ready === 1 ? "" : "s"}</button></div>`;
      preview.querySelector("[data-import-run]").addEventListener("click", runImport);
    } catch (error) {
      preview.innerHTML = "";
      errorBox.textContent = errorText(error);
    }
  };
  const runImport = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = "Importing…";
    errorBox.textContent = "";
    try {
      const data = await request("/api/users/import", { method: "POST", body: { students, dryRun: false, ...options() } });
      finished = true;
      const created = data.results.filter((item) => item.status === "created");
      const generated = created.filter((item) => item.generatedPassword);
      const { skipped, errors } = data.summary;
      root.querySelectorAll(".field-row, .import-help, .import-tabs, [data-import-panel]").forEach((element) => element.classList.add("hidden"));
      preview.innerHTML = `<div class="import-done"><strong>Imported ${created.length} student${created.length === 1 ? "" : "s"}.</strong> ${skipped ? `${skipped} skipped because they already exist. ` : ""}${errors ? `${errors} row${errors === 1 ? "" : "s"} with problems ${errors === 1 ? "was" : "were"} not imported.` : ""}</div>
        ${generated.length ? `<p class="subtle">${generated.length} student${generated.length === 1 ? "" : "s"} received a generated password. Download the list now and share each password privately: it is not shown again.</p><button class="btn btn-primary btn-small" type="button" data-import-passwords>Download passwords (CSV)</button>` : ""}
        ${resultTable(data.results, generated.length > 0)}
        <div class="modal-actions import-actions"><button class="btn btn-secondary" type="button" data-close-import>Done</button></div>`;
      preview.querySelector("[data-import-passwords]")?.addEventListener("click", () => downloadCsv("imported-student-passwords.csv", [
        ["Name", "Email", "School ID", "Section", "Program", "Password"],
        ...generated.map((item) => [item.fullName, item.email, item.studentNumber, item.section, item.program, item.generatedPassword])
      ]));
      showToast(`Imported ${created.length} student${created.length === 1 ? "" : "s"}.`);
    } catch (error) {
      errorBox.textContent = errorText(error);
      button.disabled = false;
      button.textContent = "Try the import again";
    }
  };
  // "Type in a table": a small spreadsheet in the window. Rows become students for the same preview and import.
  const grid = root.querySelector("[data-import-grid]");
  const sectionChoices = sections.map((section) => section.name);
  const gridInput = (field, value = "") => {
    const label = `aria-label="${escapeHtml(field.label.replace(" *", ""))}"`;
    if (field.options) {
      const options = field.key === "section" ? sectionChoices : field.options;
      return `<select data-field="${field.key}" ${label}><option value="">${field.key === "section" ? "Default" : "—"}</option>${options.map((option) => `<option value="${escapeHtml(option)}" ${String(option).toLowerCase() === String(value).toLowerCase() ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}</select>`;
    }
    return `<input data-field="${field.key}" ${label} value="${escapeHtml(value)}" ${field.key === "email" ? 'type="email" inputmode="email"' : ""} autocomplete="off" spellcheck="false">`;
  };
  function gridStudents() {
    return [...grid.rows].map((row, index) => {
      const item = { line: index + 1 };
      row.querySelectorAll("[data-field]").forEach((control) => { item[control.dataset.field] = control.value.trim(); });
      return item;
    }).filter((item) => importGridFields.some((field) => item[field.key]));
  }
  const renumber = () => {
    [...grid.rows].forEach((row, index) => { row.cells[0].textContent = String(index + 1); });
    const filled = gridStudents().length;
    root.querySelector("[data-grid-count]").textContent = `${filled} student${filled === 1 ? "" : "s"} typed`;
  };
  const addGridRows = (count) => {
    for (let index = 0; index < count; index += 1) {
      const row = document.createElement("tr");
      row.innerHTML = `<td class="import-grid-number"></td>${importGridFields.map((field) => `<td>${gridInput(field)}</td>`).join("")}<td><button type="button" class="link-button" data-grid-remove aria-label="Remove this row">Remove</button></td>`;
      grid.appendChild(row);
    }
    labelTableCells(root);
    renumber();
  };
  grid.addEventListener("input", renumber);
  grid.addEventListener("change", renumber);
  grid.addEventListener("click", (event) => {
    if (!event.target.closest("[data-grid-remove]")) return;
    event.target.closest("tr").remove();
    if (!grid.rows.length) addGridRows(1);
    renumber();
  });
  // Paste rows copied from Excel or Google Sheets: tab-separated cells, one line per row.
  grid.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text/plain") || "";
    if (!/[\t\n]/.test(text.trim())) return;
    event.preventDefault();
    let lines = text.replace(/\r/g, "").split("\n").filter((line) => line.trim());
    if (/last\s*name|e-?mail/i.test(lines[0] || "")) lines = lines.slice(1);
    const startRow = event.target.closest("tr").sectionRowIndex;
    const startColumn = Math.max(0, importGridFields.findIndex((field) => field.key === event.target.dataset.field));
    const needed = startRow + lines.length - grid.rows.length;
    if (needed > 0) addGridRows(needed);
    lines.forEach((line, lineIndex) => {
      line.split("\t").forEach((value, cellIndex) => {
        const field = importGridFields[startColumn + cellIndex];
        if (!field) return;
        const control = grid.rows[startRow + lineIndex].querySelector(`[data-field="${field.key}"]`);
        if (control.tagName === "SELECT") {
          const match = [...control.options].find((option) => option.value.toLowerCase() === value.trim().toLowerCase());
          control.value = match ? match.value : "";
        } else control.value = value.trim();
      });
    });
    renumber();
    showToast(`Pasted ${lines.length} row${lines.length === 1 ? "" : "s"}.`);
  });
  root.querySelector("[data-grid-add]").addEventListener("click", () => {
    addGridRows(5);
    grid.rows[grid.rows.length - 5]?.querySelector("input")?.focus();
  });
  root.querySelector("[data-grid-clear]").addEventListener("click", () => {
    grid.innerHTML = "";
    addGridRows(5);
    students = [];
    preview.innerHTML = "";
  });
  root.querySelector("[data-grid-check]").addEventListener("click", async () => {
    errorBox.textContent = "";
    sheets = [];
    setSheetMode(false);
    students = gridStudents().map((item) => ({ password: "", ...item }));
    if (!students.length) {
      preview.innerHTML = "";
      errorBox.textContent = "Type at least one student (Last name, First name, and Email).";
      return;
    }
    await runPreview();
  });
  addGridRows(5);
  root.querySelectorAll("[data-import-mode]").forEach((tab) => tab.addEventListener("click", () => {
    const mode = tab.dataset.importMode;
    root.querySelectorAll("[data-import-mode]").forEach((other) => {
      other.classList.toggle("is-active", other === tab);
      other.setAttribute("aria-selected", String(other === tab));
    });
    root.querySelectorAll("[data-import-panel]").forEach((panel) => { panel.hidden = panel.dataset.importPanel !== mode; });
    students = [];
    sheets = [];
    setSheetMode(false);
    preview.innerHTML = "";
    errorBox.textContent = "";
    if (mode === "file") root.querySelector("[data-import-file]").value = "";
    (mode === "type" ? grid.querySelector("input") : root.querySelector("[data-import-template]")).focus();
  }));
  root.querySelector("[data-import-file]").addEventListener("change", async (event) => {
    const file = event.currentTarget.files[0];
    students = [];
    sheets = [];
    setSheetMode(false);
    preview.innerHTML = "";
    errorBox.textContent = "";
    if (!file) return;
    try {
      const content = await readStudentFile(file);
      if (content.sheets) {
        sheets = content.sheets;
        setSheetMode(true);
        if (!sheets.some((sheet) => sheet.rows.length)) throw new Error("The attendance sheet has no student rows under the heading.");
        return await runPreview();
      }
      students = content.students;
      if (!students.length) throw new Error("No student rows were found under the header row.");
      await runPreview();
    } catch (error) {
      errorBox.textContent = errorText(error);
    }
  });
  ["[data-import-section]", "[data-import-program]", "[data-import-create-sections]"].forEach((selector) =>
    root.querySelector(selector).addEventListener("change", runPreview));
  root.querySelector("[data-import-file]").focus();
}

// On small screens tables are shown as stacked cards (see style.css), so each cell carries its
// column name. Tables are re-rendered often, so label any new rows as they appear.
function labelTableCells(root) {
  root.querySelectorAll("table").forEach((table) => {
    const headings = [...table.querySelectorAll("thead th")].map((heading) => heading.textContent.trim());
    table.querySelectorAll("tbody tr").forEach((row) => {
      [...row.children].forEach((cell, index) => {
        if (headings[index] && cell.dataset.label !== headings[index]) cell.dataset.label = headings[index];
      });
    });
  });
}

let tableLabelFrame = 0;
new MutationObserver(() => {
  if (tableLabelFrame) return;
  tableLabelFrame = requestAnimationFrame(() => {
    tableLabelFrame = 0;
    labelTableCells(document.body);
  });
}).observe(document.body, { childList: true, subtree: true });

setupBackToTop();
boot();
