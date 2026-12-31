const paths = {
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  history: "M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2",
  offline: "M3 3l18 18M7 7a7 7 0 0 0-1 12h11M10 4a7 7 0 0 1 8 6 5 5 0 0 1 3 7",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9.5 9a2.6 2.6 0 1 1 4 2.2Q12 12 12 13.5M12 17h.01",
  down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  receipt: "M5 3Q5 2 6 2h8l5 5v14q0 1-1 1H6q-1 0-1-1zM14 2v6h5M9 12h6m-6 4h5",
  folder: "M2 18V6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z",
  refresh:
    "M3 5v5h5M21 19v-5h-5M3.5 10a8.6 8.6 0 0 1 16-3M20.5 14a8.6 8.6 0 0 1-16 3",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2",
  chip: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  cell: "M4 3h16q1 0 1 1v16q0 1-1 1H4q-1 0-1-1V4q0-1 1-1M3 9h18M3 15h18M9 3v18",
  link: "M10 13a5 5 0 0 0 7 .5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.5l-3 3a5 5 0 0 0 7 7l2-2",
  shield: "M12 2 3.5 5v6q0 7 8.5 11 8.5-4 8.5-11V5zM8 12l3 3 5-6",
  check: "M5 12l4 4L19 6",
  ok: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7.5 12l3 3 6-6",
  close: "M6 6l12 12M18 6 6 18",
  upload: "M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9h.01",
  lock: "M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2M7 10V7a5 5 0 0 1 10 0v3",
  copy: "M9 9h12v12H9zM5 15H3V3h12v2",
  save: "M4 3h12l5 5v13H3V3z M8 3v6h8V3M8 21v-7h8v7",
  eye: "M2 12Q12-4 22 12 12 28 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  calc: "M4 3h16v18H4zM8 7h8M8 12h.1m4 0h.1m4 0h.1M8 16h.1m4 0h.1m4 0h.1",
  branch: "M4 2v12q0 3 3 3h12m-4-4 4 4-4 4",
};
const icon = (name, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
function sheet(size = 34) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 40 40">
<path fill="#16a16d" d="M9 5Q9 2 12 2H27L36 11V35Q36 38 33 38H12Q9 38 9 35Z"/>
<path fill="#98e4b6" d="M27 2V9Q27 11 29 11H36Z"/>
<path fill="#087946" d="M9 21H36V35Q36 38 33 38H12Q9 38 9 35Z"/>
<path fill="none" stroke="#9de6bf" stroke-width="1.4" d="M19 15H32V29H19M19 20H32M19 25H32M26 15V29"/>
<rect y="11.5" width="22" height="21" rx="3" fill="#086136"/>
<path d="M6 16H9.4L11.6 20.2 13.8 16H17L13.3 22 17 28H13.5L11.4 23.8 9 28H5.8L9.6 22Z" fill="white"/></svg>`;
}
const $ = (q) => globalThis.document?.querySelector(q),
  main = $("#main"),
  dialog = $("#drawer");
globalThis.document
  ?.querySelectorAll("[data-icon]")
  .forEach(
    (el) =>
      (el.outerHTML = icon(
        el.dataset.icon,
        el.dataset.icon === "help" ? 21 : 17,
      )),
  );
const esc = (v) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

export { $, icon, sheet, main, dialog, esc };
