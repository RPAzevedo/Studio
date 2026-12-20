/** @jsxImportSource hono/jsx */

// Studio runs on the user's own machine, so the server's local time zone is the user's.

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-20T10:11:12.345Z" → "2026-12-20 11:11:12" in local time, or the input when it isn't a date. */
export function localTime(iso: string, opts: { seconds?: boolean } = {}): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}${opts.seconds === false ? "" : `:${pad(d.getSeconds())}`}`;
  return `${date} ${time}`;
}

/** "just now", "5 min ago", "3 h ago", "2 days ago"; past a month, the local date. */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const s = Math.round((now - t) / 1000);
  // A few minutes ahead is clock skew between this machine and GitHub, not a real future time.
  if (s < -300) return localTime(iso, { seconds: false });
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86400);
  if (days < 30) return days === 1 ? "yesterday" : `${days} days ago`;
  return localTime(iso).slice(0, 10);
}

/**
 * A timestamp. `relative` shows "3 h ago" with the local time on hover, for scanning lists;
 * otherwise the local time shows, with the relative one on hover.
 */
export function When(props: { iso?: string; relative?: boolean }) {
  const { iso } = props;
  if (!iso) return null;
  const local = localTime(iso);
  const rel = relativeTime(iso);
  return (
    <time datetime={iso} title={props.relative ? local : rel}>
      {props.relative ? rel : local}
    </time>
  );
}
