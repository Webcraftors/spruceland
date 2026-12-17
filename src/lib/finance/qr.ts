import qrcode from "qrcode-generator";

/** Scannable QR (SVG) for the ZRA verification payload, drawn in the browser — no third-party
 *  QR service sees the receipt data. Error correction M; size picked automatically. */
export function qrMatrix(payload: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(payload, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

export function qrSvg(payload: string, quiet = 4): string {
  const m = qrMatrix(payload);
  const size = m.length + quiet * 2;
  let d = "";
  m.forEach((row, r) => row.forEach((dark, c) => { if (dark) d += `M${c + quiet} ${r + quiet}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
