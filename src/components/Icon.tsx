// Small inline icon set (stroke icons, 20px).
const paths: Record<string, string> = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  channels: "M4 6h16v12H4z M10 9.5v5l4.5-2.5z",
  calendar: "M4 6h16v14H4z M4 10h16 M9 3v4 M15 3v4",
  projects: "M3 7l9-4 9 4-9 4-9-4z M3 12l9 4 9-4 M3 17l9 4 9-4",
  pipeline: "M4 6h6v4H4z M14 14h6v4h-6z M10 8h4v8 M14 16h-4",
  assistant: "M12 3l1.8 4.7L18.5 9l-4.7 1.8L12 15.5l-1.8-4.7L5.5 9l4.7-1.3z M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z",
  settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M19.4 13a7.6 7.6 0 0 0 0-2l2-1.6-2-3.4-2.4.9a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.6a7.4 7.4 0 0 0-1.7 1l-2.4-.9-2 3.4L6.6 11a7.6 7.6 0 0 0 0 2l-2 1.6 2 3.4 2.4-.9a7.4 7.4 0 0 0 1.7 1L11 21h4l.4-2.6a7.4 7.4 0 0 0 1.7-1l2.4.9 2-3.4z",
  sun: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z M12 1v2 M12 21v2 M4.2 4.2l1.4 1.4 M18.4 18.4l1.4 1.4 M1 12h2 M21 12h2 M4.2 19.8l1.4-1.4 M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  plus: "M12 5v14 M5 12h14",
  refresh: "M20 11a8 8 0 0 0-14.9-3.9L3 9 M3 4v5h5 M4 13a8 8 0 0 0 14.9 3.9L21 15 M21 20v-5h-5",
  trash: "M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3",
  star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z",
  back: "M15 18l-6-6 6-6",
  chevL: "M15 18l-6-6 6-6",
  chevR: "M9 6l6 6-6 6",
  external: "M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6",
  bell: "M6 16V11a6 6 0 1 1 12 0v5l2 2H4z M10 21h4",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  users: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1 M9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M22 19v-1a4 4 0 0 0-3-3.9 M16 3.1a3.5 3.5 0 0 1 0 6.8",
  video: "M3 6h13v12H3z M16 10l5-3v10l-5-3z",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 7v5l3 2",
  download: "M12 3v12 M7 10l5 5 5-5 M4 21h16",
  key: "M15 7a4 4 0 1 1-3.9 4.9L3 20v-3h3v-3h3l1.1-1.1A4 4 0 0 1 15 7z",
  check: "M5 12l5 5L20 7",
  x: "M6 6l12 12 M18 6L6 18",
  play: "M7 4l13 8-13 8z",
  stop: "M6 6h12v12H6z",
  record: "M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z",
  folder: "M3 6h6l2 2h10v11H3z",
  image: "M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 6 M15 9a1.5 1.5 0 1 0 0-.01",
  text: "M4 6h16 M4 12h16 M4 18h10",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  copy: "M8 8h12v12H8z M4 16V4h12",
  clip: "M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9",
  grip: "M9 5h.01 M15 5h.01 M9 12h.01 M15 12h.01 M9 19h.01 M15 19h.01",
  top: "M5 4h14 M12 20V9 M7 13l5-5 5 5",
  upload: "M12 16V4 M6 10l6-6 6 6 M4 20h16",
  send: "M4 12l16-8-6 16-3-7z M11 13l9-9",
  chart: "M4 20V10 M10 20V4 M16 20v-7 M22 20H2",
  google: "M21 12.2c0-.7-.1-1.3-.2-1.9H12v3.6h5c-.2 1.2-.9 2.2-1.9 2.8v2.3h3.1c1.8-1.7 2.8-4.1 2.8-6.8z M12 21c2.6 0 4.7-.9 6.2-2.3l-3.1-2.3c-.8.6-1.9.9-3.1.9-2.4 0-4.4-1.6-5.1-3.8H3.7v2.4C5.2 19 8.4 21 12 21z M6.9 13.5c-.2-.6-.3-1.1-.3-1.7s.1-1.2.3-1.7V7.7H3.7C3.1 9 2.7 10.4 2.7 11.8s.4 2.8 1 4.1z M12 6.3c1.3 0 2.5.5 3.5 1.4l2.6-2.6C16.6 3.7 14.5 2.7 12 2.7 8.4 2.7 5.2 4.7 3.7 7.7l3.2 2.4C7.6 7.9 9.6 6.3 12 6.3z",
  unity: "M12 2l8.5 5v10L12 22l-8.5-5V7z M12 2v10 M20.5 7L12 12 M3.5 7L12 12 M12 12v10",
};

export default function Icon({ name, size = 18, fill = false }: { name: keyof typeof paths | string; size?: number; fill?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke="currentColor"
         strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {(paths[name] || "").split(" M").map((d, i) => <path key={i} d={(i ? "M" : "") + d} />)}
    </svg>
  );
}
