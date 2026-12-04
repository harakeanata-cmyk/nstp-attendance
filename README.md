# NSTP Attendance

A self-hosted NSTP attendance portal with QR and barcode scanning, role-based access, sections, and written assignment/reflection submissions.

## Run locally

1. Install Node.js 20 or newer.
2. In this folder, run `npm install`.
3. Run `npm start`.
4. Open `http://localhost:3000` and create the first administrator account with separate name fields, an institutional email, and an app-managed password.

The database is created at `data/attendance.sqlite`. Back up this file regularly. Set `PORT` to change the listening port, or `DATA_DIR` to store the database in a different directory. The app uses `Asia/Manila` by default; set `TIME_ZONE` to an IANA timezone if needed. Attachments are stored in the database; attachments uploaded before this change remain in `data/uploads/`.

## Deploy on Vercel

Vercel has no permanent disk and runs several copies of the app at once, so the deployment needs a shared database. The app chooses one from the environment variables:

1. **Supabase (PostgreSQL)** when a `postgres://` connection string is set: `DATABASE_URL`, or the `POSTGRES_URL` that Vercel's Supabase integration adds (a custom prefix such as `STORAGE_POSTGRES_URL` also works). Use Supabase's pooled connection string (port 6543) on Vercel.
2. **[Turso](https://turso.tech)** when a `libsql://` address is set: `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`, or the prefixed names Vercel's Turso integration adds (such as `STORAGE_URL` and `STORAGE_AUTH_TOKEN`).
3. Otherwise the local SQLite file in `DATA_DIR`.

The app creates its tables on first start. In Supabase it also turns on row level security for them, which blocks Supabase's public web API from reading the tables; the app's own connection is not affected. When the shared database is empty on Vercel, the app creates the demo accounts so the sign-in page works right away. After adding or changing database variables, redeploy. Without a shared database, a Vercel deployment falls back to a temporary database that is wiped when Vercel restarts the app and is not shared between copies, so sign-ins fail and the sign-in page shows a warning. Vercel limits request bodies to 4.5 MB, so larger attachments cannot be uploaded there.

Student account setup links are emailed only after SMTP delivery is configured with `SMTP_HOST`, `MAIL_FROM`, and optionally `SMTP_PORT`, `SMTP_SECURE=true`, `SMTP_USER`, and `SMTP_PASS`. Set `APP_BASE_URL` to the public HTTPS address of the app so emailed links point to the right host. The app never emails passwords; student accounts must already be on the roster, and students verify their institutional email with a single-use link that expires after 30 minutes.

The sign-in page offers separate quick demo logins for student (`demo.student`), facilitator (`demo.facilitator`), and admin (`demo.admin`). After initial administrator setup, the app creates any missing demo accounts and a `Demo Section` for the demo student and facilitator. Demo sign-in is always enabled in this demo-only installation. Demo admins can change data, so use these shortcuts only on an installation containing demo records, never on a live roster.

Run `npm test` to check the attendance policy calculations.

## Android field scanner

The companion Flutter app in the `NSTP-Offline-Scanner-Starter` folder connects to this deployment at `https://nstp-attendance.vercel.app`. Sign in on the phone with an app-managed admin or assigned facilitator username and password. A student account can also scan while facilitator-granted scanner permission is active. The website's one-click demo login does not provide a password for the phone.

`POST /api/mobile/login` issues a seven-day bearer token. `GET /api/mobile/bootstrap` returns the current scanner identity, semester, and the authorized student codes for offline use. The phone stores the token in Android secure storage and caches the roster in SQLite. `POST /api/mobile/attendance/sync` accepts up to 50 saved events per request, checks the scanner's current section and permission, and applies the website's attendance schedule to each captured UTC time. Accepted event IDs are stored so a retry cannot create a second attendance record. The response marks each event accepted or rejected with a reason; the phone retains both states in Activity. `POST /api/mobile/logout` revokes the token while online.

Offline events must reach the website within seven days and cannot have a capture time more than five minutes ahead of server time. Staff should review unusual offline times because a device owner can change the phone clock. The phone keeps pending events after sign-out and uploads them only after the original scanner account signs in again. Demo scans are local only.

For camera scanning on devices other than localhost, serve the app over HTTPS because browsers restrict camera access on insecure origins.

## Archiving to a NAS

Admins can send archived assignments straight to the school NAS (Synology, QNAP, or any NAS with WebDAV). Each upload is one ZIP file containing `assignment.txt` (the details and instructions), `submissions.csv` (every student revision, with name, email, school ID, program, and section), and all assignment and submission attachments.

1. On the NAS, turn on WebDAV (on Synology: **Package Center → WebDAV Server**, HTTPS port 5006) and create a folder for the archives, such as `nstp-archives`.
2. Make WebDAV reachable from the internet, for example with the NAS vendor's remote-access service (Synology QuickConnect or DDNS) or a router port forward. The Vercel deployment runs on the internet, so it cannot reach a NAS that is only on the school network. An installation running on a school computer can use the NAS's local address instead.
3. In Vercel, open the project, then **Settings → Environment Variables**, and add:
   - `NAS_WEBDAV_URL`: the folder's WebDAV address, for example `https://school-nas.example.edu:5006/nstp-archives`
   - `NAS_USERNAME` and `NAS_PASSWORD`: a NAS account that may write to that folder (create a separate account for the app)
   - `NAS_ALLOW_SELF_SIGNED=true`, only if the NAS uses its own self-signed certificate
4. Redeploy. **Assignments → Archives** then shows the NAS as connected.

Archive an assignment from **Assignments** or **Index**, then use **Send to NAS** (or **Send all archived to NAS**) in **Archives**. Every upload, including failed ones and the reason, is listed under **Sent to NAS** and in **Audit history**. Archives stay in the app until you delete them, so check the NAS copy before deleting.

## Keeping collaborator copies in sync

The shared VS Code workspace settings fetch GitHub updates every three minutes, so incoming commits appear in Source Control. Auto-fetch does not overwrite local files; each collaborator still needs to use **Pull** or **Sync Changes** to apply updates safely.

Workspace modules are tracked in the page URL. The app opens to Attendance by default; browser Back and Forward within the app return to the previous module, and reloading keeps the current module open. Returning to the app through browser Back or Forward requires a fresh sign-in for every role. API responses and the app document are sent with `Cache-Control: no-store`. The app requests the browser's standard confirmation before a reload or full-page navigation. Browsers may suppress this prompt until the page has received user interaction, control the wording themselves, and do not allow a site to trigger reload confirmations on other websites.

## Attendance policy

- The QR/barcode scanner accepts attendance on any calendar day. Students can check in and out once per date.
- Default check-in opens at 7:30 AM and is on time through 8:00 AM; later check-ins are accepted and marked late. Admins can set a different schedule for any date from **Session times**.
- Check-out is allowed only within the configured time range (default 10:30–11:00 AM). An OUT without an IN is recorded as late; a check-in without an OUT is marked **Time out** after the check-out window closes.
- Semester summaries and absence/drop calculations continue to count Saturdays only; weekday scans appear in daily records but do not change Saturday standing.
- Admins and facilitators can void active attendance records for current or past dates; facilitators are limited to their own section. Students can request a void for their own active record, but it stays active until an admin or facilitator approves the request. Staff can also reject requests; voiding preserves the record for review and lets the student be scanned again.
- The **Attendance** module includes selectable semester summaries: First Semester (June 22–December 21, 2026) and Second Semester (December 22, 2026–June 21, 2027). Reports count Saturday sessions only, show present and late marks separately, and exclude future or not-yet-completed Saturday sessions from current results.
- The scanner's semester dropdown assigns each new check-in to the selected semester, regardless of the calendar date. Saturday scans assigned outside that semester's date range appear as additional sessions in its report; the scan date itself remains unchanged. Attendance OUT must use the same semester selected for its IN.
- A late mark is recorded as a late attendance, and each set of three late marks adds one absence.
- A missed Saturday is counted as an absence after that session date has passed. Weekday scans do not count as Saturday sessions or absences. Three absences (including late-converted absences) marks the student as dropped.
- Admins can scan all sections; facilitators can scan only their assigned section; a student can scan within their own section only while facilitator permission is active. Only facilitators and admins can void attendance; a student scanner cannot void records.
- Admins configure separate CWTS and LTS session times for each date. Every student account is assigned to CWTS or LTS, and attendance scans use that student's program schedule.

## Roles and submissions

- Admins create sections, accounts, assignments, set per-date session times, and scan student QR codes or Code 128 barcodes. First-time setup and account forms in **People** and **My section** use separate name fields, an institutional email, and a password managed by this app. Institutional emails are the sign-in usernames; the app does not verify email ownership or authenticate institutional passwords. Existing usernames remain usable for existing accounts. Every student account receives its own QR code and barcode; students can view and download both from **Attendance**, and admins can download them from **People**.
- Students can request account setup using the institutional email and name already listed on their roster account. With SMTP configured, the app emails a single-use password setup link rather than revealing or sending the existing password. Admins and facilitators create roster accounts, assign a section and CWTS/LTS program, and set an initial app-managed password. Middle name and suffix are optional; names support punctuation such as hyphens and apostrophes. Facilitators can assign a section to older student accounts that have no section yet.
- Students can also be scanned with the barcode on their school ID card. Admins and facilitators enter the number printed under that barcode (for example `2023660`) as the student's **School ID number** when creating the account, or with **Add**/**Edit** in the School ID column of **People** or **My section**. Each number can belong to one student only. The scanner also accepts the number typed into the manual entry field.
- Institutional emails (or legacy usernames for existing accounts) appear alongside student names in attendance, scanner, roster, scanner-permission, and Submissions review views. Authorized scanners can enter the email or username manually when a camera is unavailable.
- Admins can assign facilitators to sections from **Sections**; **People** displays each facilitator's assigned section. Assigning a facilitator who already belongs to another section moves them. Clicking a section bar in **Sections** shows its assigned facilitator(s) and enrolled students. Facilitators can view their assigned section under **My section**, add student accounts to only that section, view its attendance and student codes, record attendance there, and authorize one student from that section to scan classmates' attendance codes until permission is revoked.
- The attendance scanner displays students marked present or late for the current date below the scan controls and refreshes the list after successful scans. Choose the semester for each attendance record in the scanner before scanning.
- **Assignments** combines assignment work and excuse letters in separate tabs. Students can open an assignment or facilitator activity to read its instructions, write a response, and attach up to three PDF/JPG/PNG files per revision; they can revise before the assignment closes. Admins can post assignments for all sections; facilitators can post activities for their assigned section and review only that section's submissions. Both can attach up to three files and set optional open/close dates. Each file is limited to 10 MiB; submission revisions and attachments remain available in the history.
- Students can submit excuse letters with up to three PDF/JPG/PNG attachments (10 MiB each) from **Assignments**. Facilitators can approve or reject requests for their section; the decision and reviewer are recorded, and approval does not automatically alter attendance. Staff can open an individual attendance report from the student roster.
- Students can request a void for their own attendance from **Attendance**. An authorized student scanner can request a void for a classmate in its assigned section after scanning that student's code. Requests leave attendance active until an admin or facilitator approves them; staff can also void attendance directly. Facilitators can grant one student in their section scanner access at a time. Revoking permission asks for confirmation.
- There is no section-count limit. Admins can rename sections and delete empty ones (move a section's students and delete its activities first; its facilitators are unassigned automatically).
- **User management** (admin): create accounts, edit any account's name, email, role, program, section, and school ID number, reset passwords (the person is signed out of every device), and delete accounts. Admins cannot change their own role or delete their own account, and the last admin account cannot be removed. Deleting a student also deletes their attendance, submissions, and excuse letters; assignments posted by a deleted staff account are kept.
- **Light and dark mode**: after signing in, the sun/moon button in the top bar switches themes for students, facilitators and admins. The choice is remembered on that device; until one is chosen, the app follows the device setting. The sign-in screens always use the light look.
- **Sign out** asks "Are you sure you want to log out?" first, for every role; choose **Yes, log out** to finish or **Cancel** to stay signed in. Moving between pages shows a short loading bar and placeholder before the page fades in, and cards, buttons and numbers stay still on hover.
- **Import students** (admin, in **User management**) adds many student accounts at once from an Excel (.xlsx) or CSV file, up to 1,000 rows per file. The first row holds the column names: Last name, First name, and Email are required; Middle name, Suffix, Program (CWTS or LTS), Section, School ID, Course, Year, and Password are optional, and a single Name column written as "Last, First Middle" also works. **Download a template** in the import window gives a ready file. The app checks every row and shows a preview before anything is saved; rows with problems (missing names, invalid or duplicate emails, unknown programs or sections, used school IDs) are listed with the reason and left out. Choose a section and program for rows that leave them blank, and optionally create sections named in the file that do not exist yet. Existing accounts (same email) are skipped, never changed. Students without a password in the file get a generated one: download the password list right after the import, because it is not shown again. Old .xls files must be saved as .xlsx or .csv first.
- Facilitators can be assigned, moved, or unassigned from **Sections**; **User management** lists each facilitator's current section. Moving or unassigning a facilitator revokes the scanner access they granted in their previous section.
- **Program list** (admins and facilitators) shows students as "LAST, FIRST MIDDLE" with program, course, and year in one table. Choose a **Section** (for example SECTION A, or all sections) and a **Program** (CWTS, LTS, or both) from the drop-downs, and search by name, email, course, or school ID. Facilitators see their own section. CWTS and LTS are never mixed: the list groups students by section and then program, each group numbered from 1. **Download attendance sheet** downloads exactly what is chosen as an Excel file laid out for printing: one tab per section and program (for example "Section A - CWTS" and "Section A - LTS"), headed by the section and its facilitator, a line with the **Sheet date**, then numbered rows with name, course, year, program, email, and TIME IN / TIME OUT. Times recorded in the app for that date are filled in; the rest are left blank to write in.
- **Importing filled-in attendance sheets** (admin): choose the sheet in **User management → Import students**. Each tab (or each "SECTION … FACILITATOR (NAME)" heading) is read as one section, and a preview lists every change before anything is saved:
  - Students are matched by email, or by name within the section (name order and punctuation do not matter). Course, year, and program are updated, and students listed under a different section are moved to it.
  - Names the app does not know are created as new students when the Email column has their institutional email (download the generated passwords afterwards); otherwise they are listed as problems.
  - The facilitator named in the heading is assigned to the section when a facilitator account with that name exists (credentials such as ", RMT" are ignored).
  - TIME IN and TIME OUT are recorded for the date on the sheet (not for future dates). Times written like 7:55 AM, 13:05, or typed as times in Excel all work; without AM/PM, 1–6 o'clock is read as afternoon. Times already recorded in the app are kept, and voided attendance is left alone. A student whose account is newer than the sheet date is treated as enrolled from that date.
  - Tick **Create sections from the file** to add sections named in a heading that do not exist yet. The paper layout without an Email column works too.
- **Course and year level** (optional) can be set for each student when creating or editing an account, and as **Course** and **Year** columns when importing. Accounts created before name parts were stored show their full name split as best possible; edit the account to set the last, first, and middle names exactly.
- **Assignments** has a sub-menu: **Index** (a searchable table of every active assignment), **Assignments**, **Excuse letters**, and **Archives** (staff). Admins can edit, archive, restore, and delete any assignment; facilitators can do the same for activities posted to their own section. Archived assignments are hidden from students and closed to new responses; deleting an assignment permanently removes its submissions and attachments.
- **Audit history** (admin) records who did what and when: sign-ins (including failed attempts), account, section, and facilitator changes, attendance scans and voids, assignment changes, archives, and NAS uploads. It can be searched by person, action, or details.

The first-run setup creates the initial admin. Do not expose this app to the public internet without deploying it behind HTTPS and an appropriate production security setup.
