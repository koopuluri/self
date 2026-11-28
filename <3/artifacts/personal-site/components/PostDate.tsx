import { formatPostDate } from '@/lib/post-date.mjs';

export function PostDate({ date }: { date?: string }) {
  return date ? <time dateTime={date}>{formatPostDate(date)}</time> : null;
}
