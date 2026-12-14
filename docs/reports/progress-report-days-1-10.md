# NSTP Attendance System — Progress Report, Days 1–10

**Period:** December 1–14, 2026 (10 working days, Monday to Friday)
**Live system:** https://nstp-attendance.vercel.app
**Source code:** GitHub, `harakeanata-cmyk/nstp-attendance` (`main` branch)
**Prepared:** December 14, 2026

This report is based on the project's GitHub history, 120 recorded changes, and on the daily change records in [docs/changes](../changes/).

---

## 1. Summary

In ten working days the NSTP Attendance System grew from a local prototype into a live website that admins, facilitators, and students can use on computers and phones.

| | Day 1 | Day 10 |
|---|---|---|
| Where it runs | One computer (local only) | Live website on Vercel with a cloud database (Supabase PostgreSQL) |
| Programs | CWTS, LTS | CWTS, LTS, **ROTC**, plus student categories |
| Main modules | Attendance, scanner, sections, people, written submissions | 11 modules (see section 4) |
| Scanning | App QR code and barcode | App QR code, app barcode, **school ID card barcode**, Android field scanner |
| Devices | Desktop layout | Desktop, tablet, and phone layouts, light and dark mode |
| Automated tests | 3 test files | 6 test files (16 tests), also checked on PostgreSQL |

**Current status:** live and working. All automated tests pass. Every change is saved on GitHub and recorded in a dated change record.

---

## 2. Day-by-day progress

| Day | Date | Recorded changes | Main work |
|---|---|---|---|
| 1 | Tue, Dec 1 | — | Base system built and prepared for its first upload: Saturday attendance rules, QR/barcode scanning, roles, sections, and written submissions. |
| 2 | Wed, Dec 2 | 17 | First upload to GitHub. NSTP logo and campus photo on the sign-in page. Student self-signup tried, then replaced by institutional-email accounts. Dashboards polished. Collaborator sync workflow set up. |
| 3 | Thu, Dec 3 | 32 | Demo quick logins. **Attendance void requests** reviewed by staff. Student profile and attendance report window. Facilitator activities for their own section. Submissions renamed **Assignments**. Facilitators assigned from the Sections page. Role filter for accounts. |
| 4 | Fri, Dec 4 | 26 | **Put online on Vercel** with a shared cloud database (Turso, then Supabase). Phone-friendly layout. **School ID card barcode** scanning. **User management**, archives with NAS upload, **audit history**. **Android field scanner** connected (collaborator). Excel/CSV **student import**. **Light and dark mode**. Printable **attendance sheets**. **Analytics dashboard** and overall Excel report. |
| 5 | Mon, Dec 7 | — | No changes recorded on GitHub. |
| 6 | Tue, Dec 8 | — | No changes recorded on GitHub. |
| 7 | Wed, Dec 9 | 25 | All icons redrawn as SVG. **ROTC** program and **student categories** (Sports allowed only for CWTS and ROTC). Top tab menu. Saturday-only dates. **School year** picker. **Export accounts** (adviser request). Section names tidied and **duplicate sections merged** (for example "SECTION A" and "SECTIONA"). Sign-in page redesigned. Demo banner removed. First daily change record written. |
| 8 | Thu, Dec 10 | 7 | **Grouped menu, with a bottom bar on phones.** Typing cursor only in text boxes. Same Saturday date picker for every role. **Program transfer requests** within 14 days of enrollment, reviewed by admins only, with a full-reason review window and **supporting file attachments**. |
| 9 | Fri, Dec 11 | 3 | **QR code window** centred and sized to fit phones. **School ID numbers locked** once saved. **Scanner camera** centred on screen, and the admin **Scan QR** button fixed. Excuse letters now say **Excused / Unexcused**. |
| 10 | Mon, Dec 14 | 10 | **Facilitator profiles** (photo, message, contact, consultation hours) shown to students of that section. Scanner **Flip view** and **Switch camera** for reversed or wrong cameras. New styling for the sign-in page, the workspace, and attendance; NSTP favicon; faster start-up (collaborator). |

---

## 3. Weekly summary

### Week 1 — Days 1–4 (December 1–4): build the system and put it online
- **Goal:** a working attendance portal that the whole NSTP office can open from anywhere.
- **Done:**
  - base attendance rules (Saturday sessions, late and absence counting, drops after 3 absences);
  - QR, barcode, and school ID card scanning;
  - attendance void requests;
  - student reports;
  - facilitator activities and assignments;
  - user management with Excel/CSV import;
  - audit history;
  - archives with NAS upload;
  - printable attendance sheets;
  - analytics dashboard;
  - light and dark mode;
  - Android field scanner;
  - **deployment to Vercel with a cloud database.**
- **Result:** the system went live on **Day 4**.

### Week 2 — Days 5–9 (December 7–11): new requirements and ease of use
- **Days 5–6:** no changes recorded on GitHub.
- **Goal:** add what the NSTP office and the adviser asked for, and make the system easier to use on phones.
- **Done:**
  - ROTC and student categories;
  - school year;
  - Export accounts;
  - section name clean-up and merging;
  - new sign-in design;
  - grouped menu with a phone bottom bar;
  - one Saturday date picker for all roles;
  - program transfer requests with attachments;
  - protected school ID numbers;
  - QR code and scanner windows that fit the screen;
  - Excused/Unexcused wording for excuse letters.
- **Result:** the requested features are live, and every day's changes are written down in a dated change record.

### Week 3 so far — Day 10 (December 14): people and polish
- **Done:**
  - facilitator profiles, so students recognize their facilitator;
  - scanner camera fixes (mirrored view, Flip view, Switch camera);
  - a full styling refresh and faster start-up by the collaborator.

---

## 4. What the system can do now

| Module | Who uses it | What it does |
|---|---|---|
| Overview | Everyone | Summary cards. Analytics and Excel report (staff). **Facilitator profiles.** |
| Attendance | Everyone | Saturday attendance by date. Semester and school-year summaries. Personal QR code and barcode (students). |
| Attendance scanner | Admin, facilitators, authorized students | Camera scanning of QR codes, app barcodes, and school ID barcodes, plus manual entry. Void requests. |
| Session times | Admin | Check-in and check-out times per date. No-session Saturdays. |
| User management / My section | Admin / facilitators | Create, edit, and delete accounts. Import and export. QR codes. Locked school ID numbers. |
| Sections | Admin | Create, rename, and merge sections. Assign facilitators. |
| Program list | Admin, facilitators | Students by section, program, and category. Printable attendance sheet. |
| Scanner access | Facilitators | Let one student scan classmates. |
| Assignments | Everyone | Assignments and activities with file attachments. Excuse letters (Excused / Unexcused). Archives with NAS upload. |
| Program transfer | Students, admin | Requests to change program within 14 days of enrollment, with files. Admin review. |
| Audit history | Admin | Record of every change made in the system. |

---

## 5. Quality and testing

- **Automated tests:** 16 tests in 6 test files. They cover attendance rules, barcodes, the main workflows, program transfers, the school ID lock, and facilitator profiles. They are run before every upload, and the database-related ones are also run on PostgreSQL, the live database.
- **Browser checks:** each new screen was opened in a real browser at phone, tablet, and desktop sizes, in light and dark mode, before it was published.
- **Records:** dated change records with usage guidelines for December 9, 10, 11, and 14 are in [docs/changes](../changes/).
- **Teamwork:** two contributors work on the same GitHub project. The Android scanner and the styling refresh came from the collaborator, and each contributor fetches the other's latest changes before starting new work.

---

## 6. Open items and next steps

1. **Test the scanner camera on real phones and laptops.** The camera fixes were checked with simulated cameras. A short test on the devices the facilitators actually use is still needed.
2. **Correcting a wrong school ID number.** Saved ID numbers cannot be edited by anyone. To be decided: an admin-only correction with a required reason recorded in Audit history.
3. **Deleting students who have an ID number.** Deleting a student account still removes its ID number with it. To be decided: whether such accounts should be protected from deletion.
4. **Ask facilitators to fill in their profiles** (photo and greeting) before the next Saturday session.
5. **Change records for Days 1–6** (December 1–8) were not written at the time. The day-by-day table above is taken from the GitHub history instead.
