const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateStanding, checkInStatus, isWithinTimeWindow, saturdayCount, sessionSaturdayCount } = require("../attendance-policy");
const { holidayName, easterSunday } = require("../session-calendar");

test("check-in is on time through 8:00:59 and late starting at 8:01", () => {
  assert.equal(checkInStatus("08:00:00"), "present");
  assert.equal(checkInStatus("08:00:59"), "present");
  assert.equal(checkInStatus("08:01:00"), "late");
});

test("custom on-time cutoff marks later check-ins as late", () => {
  assert.equal(checkInStatus("07:30:59", "07:30"), "present");
  assert.equal(checkInStatus("07:31:00", "07:30"), "late");
});

test("check-out time range includes both configured minute boundaries", () => {
  assert.equal(isWithinTimeWindow("10:29:59", "10:30", "11:00"), false);
  assert.equal(isWithinTimeWindow("10:30:00", "10:30", "11:00"), true);
  assert.equal(isWithinTimeWindow("11:00:59", "10:30", "11:00"), true);
  assert.equal(isWithinTimeWindow("11:01:00", "10:30", "11:00"), false);
});

test("three late marks add one absence without immediately dropping the student", () => {
  const dates = [
    "2026-10-03", "2026-10-10", "2026-10-17", "2026-10-24", "2026-10-31",
    "2026-11-07", "2026-11-14", "2026-11-21", "2026-11-28"
  ];
  const history = dates.map((session_date, index) => ({
    session_date,
    status: index < 3 ? "late" : "present"
  }));
  assert.deepEqual(calculateStanding("2026-10-01", "2026-11-28", "2026-12-01", history), {
    lates: 3,
    absences: 1,
    dropped: false
  });
});

test("three missed Saturday sessions mark the student as dropped", () => {
  const dates = [
    "2026-10-24", "2026-10-31", "2026-11-07",
    "2026-11-14", "2026-11-21", "2026-11-28"
  ];
  const history = dates.map((session_date) => ({ session_date, status: "present" }));
  assert.deepEqual(calculateStanding("2026-10-01", "2026-11-28", "2026-12-01", history), {
    lates: 0,
    absences: 3,
    dropped: true
  });
});

test("weekday scans do not affect Saturday attendance standing", () => {
  const history = [
    { session_date: "2026-10-24", status: "present" },
    { session_date: "2026-10-26", status: "late" }
  ];
  assert.deepEqual(calculateStanding("2026-10-24", "2026-11-07", "2026-11-08", history), {
    lates: 0,
    absences: 2,
    dropped: false
  });
});

test("Saturday count includes both endpoints and ignores non-Saturdays", () => {
  assert.equal(saturdayCount("2026-11-01", "2026-11-28"), 4);
  assert.equal(saturdayCount("2026-11-29", "2026-12-04"), 0);
});

test("choosing a later date does not count Saturdays that have not happened yet", () => {
  const history = [{ session_date: "2026-11-07", status: "present" }];
  // Today is Tuesday 2026-11-10; the admin looks ahead to Saturday 2026-12-19.
  assert.deepEqual(calculateStanding("2026-11-01", "2026-12-19", "2026-11-10", history), {
    lates: 0,
    absences: 0,
    dropped: false
  });
  assert.deepEqual(calculateStanding("2026-11-01", "2026-12-19", "2026-11-10", history),
    calculateStanding("2026-11-01", "2026-11-10", "2026-11-10", history));
});

test("Saturdays without a session are never counted as absences", () => {
  const noSession = new Set(["2026-11-14", "2026-11-21"]);
  const history = [
    { session_date: "2026-11-07", status: "present" },
    { session_date: "2026-11-28", status: "present" }
  ];
  assert.deepEqual(calculateStanding("2026-11-01", "2026-11-28", "2026-12-01", history, (date) => noSession.has(date)), {
    lates: 0,
    absences: 0,
    dropped: false
  });
  assert.equal(sessionSaturdayCount("2026-11-01", "2026-11-30", (date) => noSession.has(date)), 2);
});

test("Philippine holidays that fall on a Saturday are recognized", () => {
  assert.equal(holidayName("2027-12-25"), "Christmas Day");
  assert.equal(holidayName("2026-04-04"), "Black Saturday");
  assert.equal(easterSunday(2026), "2026-04-05");
  assert.equal(holidayName("2026-11-28"), null);
});
