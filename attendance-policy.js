function previousDate(date) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

function saturdayCount(startDate, endDate) {
  if (startDate > endDate) return 0;
  const start = new Date(`${startDate}T12:00:00Z`);
  const end = new Date(`${endDate}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() + ((6 - start.getUTCDay() + 7) % 7));
  return start > end ? 0 : Math.floor((end - start) / (7 * 24 * 60 * 60 * 1000)) + 1;
}

function checkInStatus(clock, onTimeUntil = "08:00") {
  return clock > `${onTimeUntil}:59` ? "late" : "present";
}

function isWithinTimeWindow(clock, start, end) {
  return clock >= `${start}:00` && clock <= `${end}:59`;
}

function isSaturday(dateString) {
  return new Date(`${dateString}T12:00:00Z`).getUTCDay() === 6;
}

// Saturdays from startDate through endDate that hold a session (isNoSession(date) is true for
// holidays and other Saturdays without a session).
function sessionSaturdayCount(startDate, endDate, isNoSession = () => false) {
  let count = saturdayCount(startDate, endDate);
  if (!count) return 0;
  const date = new Date(`${startDate}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + ((6 - date.getUTCDay() + 7) % 7));
  for (let value = date.toISOString().slice(0, 10); value <= endDate; ) {
    if (isNoSession(value)) count -= 1;
    date.setUTCDate(date.getUTCDate() + 7);
    value = date.toISOString().slice(0, 10);
  }
  return count;
}

// Standing as of requestedDate. Only Saturday sessions that have already happened can be missed:
// choosing a later date never counts sessions that are still ahead, and today's session is still
// in progress. Saturdays without a session (holidays, suspensions) are never counted.
function calculateStanding(enrolledDate, requestedDate, today, history, isNoSession = () => false) {
  const cutoff = requestedDate < today ? requestedDate : previousDate(today);
  const lastDay = requestedDate < today ? requestedDate : today;
  const saturdayHistory = history.filter((record) => isSaturday(record.session_date) && !isNoSession(record.session_date));
  const completed = saturdayHistory.filter((record) => record.session_date <= cutoff);
  const lates = saturdayHistory.filter((record) => record.session_date <= lastDay && record.status === "late").length;
  const missedSessions = Math.max(0, sessionSaturdayCount(enrolledDate, cutoff, isNoSession) - completed.length);
  const absences = missedSessions + Math.floor(lates / 3);
  return { lates, absences, dropped: absences >= 3 };
}

module.exports = { calculateStanding, checkInStatus, isWithinTimeWindow, saturdayCount, sessionSaturdayCount };
