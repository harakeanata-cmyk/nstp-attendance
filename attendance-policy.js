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

function calculateStanding(enrolledDate, requestedDate, today, history) {
  const cutoff = requestedDate < today ? requestedDate : previousDate(requestedDate);
  const saturdayHistory = history.filter((record) => isSaturday(record.session_date));
  const completed = saturdayHistory.filter((record) => record.session_date <= cutoff);
  const lates = saturdayHistory.filter((record) => record.session_date <= requestedDate && record.status === "late").length;
  const missedSessions = Math.max(0, saturdayCount(enrolledDate, cutoff) - completed.length);
  const absences = missedSessions + Math.floor(lates / 3);
  return { lates, absences, dropped: absences >= 3 };
}

module.exports = { calculateStanding, checkInStatus, isWithinTimeWindow, saturdayCount };
