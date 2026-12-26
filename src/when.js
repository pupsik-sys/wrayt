// a moment in a few words: "14:05" today, "Yesterday 14:05", "23 Dec", "23 Dec 2025"
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function inWords(at, now = new Date()) {
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()), days = Math.round((day(now) - day(at)) / 864e5), time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
  if (days === 0) return time; if (days === 1) return 'Yesterday ' + time;
  return `${at.getDate()} ${MONTHS[at.getMonth()]}${at.getFullYear() === now.getFullYear() ? '' : ' ' + at.getFullYear()}`;
}
