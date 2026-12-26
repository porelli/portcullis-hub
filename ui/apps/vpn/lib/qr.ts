/**
 * The configuration's QR code as a matrix of dark modules, from the
 * vendored qrcode-generator 2.0.4 (the old UI's web/vendor/qrcode.js,
 * unmodified): the page draws it as React <rect>s, never from the
 * encoder's markup.
 */
import qrcode from '../vendor/qrcode-generator';

export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const rows: boolean[][] = [];
  for (let r = 0; r < n; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < n; c++) row.push(qr.isDark(r, c));
    rows.push(row);
  }
  return rows;
}
