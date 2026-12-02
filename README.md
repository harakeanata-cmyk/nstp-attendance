# NSTP Attendance

A self-hosted NSTP attendance portal with QR and barcode scanning, role-based access, sections, and written assignment/reflection submissions.

## Run locally

1. Install Node.js 20 or newer.
2. In this folder, run `npm install`.
3. Run `npm start`.
4. Open `http://localhost:3000` and create the first administrator account with separate name fields, an institutional email, and an app-managed password.

The database is created at `data/attendance.sqlite`. Back up this file regularly. Set `PORT` to change the listening port, or `DATA_DIR` to store the database in a different directory. The app uses `Asia/Manila` by default; set `TIME_ZONE` to an IANA timezone if needed.

The sign-in page offers separate quick demo logins for student (`demo.student`), facilitator (`demo.facilitator`), and admin (`demo.admin`) when those accounts exist. The demo student can use attendance scanning only when the facilitator-granted scanner permission is active. Demo sign-in is enabled by default outside production and disabled when `NODE_ENV=production`; set `ENABLE_DEMO_LOGIN=false` to turn it off in development. Demo admins can change data, so do not enable these shortcuts on an installation containing live records.

Run `npm test` to check the attendance policy calculations.

For camera scanning on devices other than localhost, serve the app over HTTPS because browsers restrict camera access on insecure origins.

## Keeping collaborator copies in sync

The shared VS Code workspace settings fetch GitHub updates every three minutes, so incoming commits appear in Source Control. Auto-fetch does not overwrite local files; each collaborator still needs to use **Pull** or **Sync Changes** to apply updates safely.

Workspace modules are tracked in the page URL. The app opens to Attendance by default; browser Back and Forward within the app return to the previous module, and reloading keeps the current module open. Returning to the app through browser Back or Forward requires a fresh sign-in for every role. API responses and the app document are sent with `Cache-Control: no-store`. The app requests the browser's standard confirmation before a reload or full-page navigation. Browsers may suppress this prompt until the page has received user interaction, control the wording themselves, and do not allow a site to trigger reload confirmations on other websites.

## Attendance policy

- The QR/barcode scanner accepts attendance on any calendar day. Students can check in and out once per date.
- Default check-in opens at 7:30 AM and is on time through 8:00 AM; later check-ins are accepted and marked late. Admins can set a different schedule for any date from **Session times**.
- Check-out is allowed only within the configured time range (default 10:30–11:00 AM). An OUT without an IN is recorded as late; a check-in without an OUT is marked **Time out** after the check-out window closes.
- Semester summaries and absence/drop calculations continue to count Saturdays only; weekday scans appear in daily records but do not change Saturday standing.
- Admins, facilitators, and currently authorized student scanners can void an active record for a current or past date from the **Attendance** module; facilitators and student scanners are limited to their own section. Voiding preserves the record for review and lets the student be scanned again. The module asks for confirmation.
- The **Attendance** module includes selectable semester summaries: First Semester (June 22–December 21, 2026) and Second Semester (December 22, 2026–June 21, 2027). Reports count Saturday sessions only, show present and late marks separately, and exclude future or not-yet-completed Saturday sessions from current results.
- The scanner's semester dropdown assigns each new check-in to the selected semester, regardless of the calendar date. Saturday scans assigned outside that semester's date range appear as additional sessions in its report; the scan date itself remains unchanged. Attendance OUT must use the same semester selected for its IN.
- A late mark is recorded as a late attendance, and each set of three late marks adds one absence.
- A missed Saturday is counted as an absence after that session date has passed. Weekday scans do not count as Saturday sessions or absences. Three absences (including late-converted absences) marks the student as dropped.
- Admins can scan all sections; facilitators can scan only their assigned section; a student can scan within their own section only while facilitator permission is active.

## Roles and submissions

- Admins create sections, accounts, assignments, set per-date session times, and scan student QR codes or Code 128 barcodes. First-time setup and account forms in **People** and **My section** use separate name fields, an institutional email, and a password managed by this app. Institutional emails are the sign-in usernames; the app does not verify email ownership or authenticate institutional passwords. Existing usernames remain usable for existing accounts. Every student account receives its own QR code and barcode; students can view and download both from **Attendance**, and admins can download them from **People**.
- Public student sign-up is disabled. Admins and facilitators create student accounts using the student's institutional email, assign a section, and set an app-managed password. Middle name and suffix are optional; names support punctuation such as hyphens and apostrophes. Facilitators can assign a section to older student accounts that have no section yet.
- Institutional emails (or legacy usernames for existing accounts) appear alongside student names in attendance, scanner, roster, scanner-permission, and assignment-submission views. Authorized scanners can enter the email or username manually when a camera is unavailable.
- Admins assign facilitators to sections. Facilitators can view their assigned section under **My section**, add student accounts to only that section, view its attendance and student codes, record attendance there, and authorize one student from that section to scan classmates' attendance codes until permission is revoked.
- The attendance scanner displays students marked present or late for the current date below the scan controls and refreshes the list after successful scans. Choose the semester for each attendance record in the scanner before scanning.
- Students can view their own attendance and submit or revise written assignment/reflection responses before the due date. A student with active facilitator-granted scanner permission can record attendance only for classmates in their own section.
- There is no section-count limit.

The first-run setup creates the initial admin. Do not expose this app to the public internet without deploying it behind HTTPS and an appropriate production security setup.
