/** The Yellow Duck mark. Decorative by default: put the product name beside it, or pass a `title`. */
export function DuckMark({
  size = 28,
  title,
}: {
  size?: number;
  title?: string;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      style={{ flex: "none" }}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path
        fill="#ffc91f"
        d="M2.6 14c2.3 2.2 5.2 2.9 8.6 2.3 1.6-.3 2.6-.9 3.2-1.8A7 7 0 1 1 25.3 14.3c1.3 1.6 2 3.5 2 5.5 0 5.1-4.8 8.7-11.7 8.7C7.2 28.5 2.1 23 2.6 14Z"
      />
      <path
        fill="#e8a200"
        d="M8.6 20.2c3 1.3 6.6 1 9.4-1-.2 3.4-2.3 5.5-5 5.5-2.3 0-4-1.7-4.4-4.5Z"
      />
      <path
        fill="#f2731c"
        d="M26 7.7c2-.2 3.8.3 4.9 1.4.4.4.3 1-.2 1.3-1.5.9-3.3 1.2-5.2.9Z"
      />
      <circle cx="21.6" cy="8" r="1.2" fill="#1f1a0e" />
    </svg>
  );
}
