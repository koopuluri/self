const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });

export function formatPostDate(value) {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(value);
  if (!match) throw new Error(`Expected ISO post date: ${value}`);
  const [, year, , day] = match;
  const iso = day ? value : `${value}-01`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (!Number.isFinite(+date) || !date.toISOString().startsWith(iso)) throw new Error(`Invalid post date: ${value}`);
  const month = monthName.format(date);
  if (!day) return `${month} ${year}`;
  return `${month} ${Number(day)}, ${year}`;
}
