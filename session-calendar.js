// Philippine holidays used to mark Saturdays without an NSTP session. Fixed-date national holidays
// plus the Holy Week days (Maundy Thursday, Good Friday, Black Saturday). Holidays whose dates are
// proclaimed each year (Eid'l Fitr, Eid'l Adha, Chinese New Year) and suspensions are added by an
// admin in Session times; an admin can also hold a session on any of these holidays.

const fixedHolidays = {
  "01-01": "New Year's Day",
  "04-09": "Araw ng Kagitingan",
  "05-01": "Labor Day",
  "06-12": "Independence Day",
  "08-21": "Ninoy Aquino Day",
  "11-01": "All Saints' Day",
  "11-02": "All Souls' Day",
  "11-30": "Bonifacio Day",
  "12-08": "Feast of the Immaculate Conception",
  "12-24": "Christmas Eve",
  "12-25": "Christmas Day",
  "12-30": "Rizal Day",
  "12-31": "Last day of the year"
};

// Easter Sunday (Gregorian calendar), as "YYYY-MM-DD".
function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function shiftDays(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

// The holiday's name for a date, or null.
function holidayName(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return null;
  const fixed = fixedHolidays[date.slice(5)];
  if (fixed) return fixed;
  const easter = easterSunday(Number(date.slice(0, 4)));
  if (date === shiftDays(easter, -3)) return "Maundy Thursday";
  if (date === shiftDays(easter, -2)) return "Good Friday";
  if (date === shiftDays(easter, -1)) return "Black Saturday";
  return null;
}

module.exports = { holidayName, easterSunday };
