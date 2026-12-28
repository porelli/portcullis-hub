// Types for the vendored qrcode-generator 2.0.4 (qrcode-generator.js, npm's
// dist/qrcode.js below a pinned header: a UMD module, loaded through its
// CommonJS branch): only what lib/qr.ts uses. The QR is drawn from
// getModuleCount() / isDark(), never from the encoder's markup.
declare namespace qrcode {
  type ErrorCorrection = 'L' | 'M' | 'Q' | 'H';
  interface QRCode {
    addData(data: string, mode?: 'Numeric' | 'Alphanumeric' | 'Byte' | 'Kanji'): void;
    make(): void;
    getModuleCount(): number;
    isDark(row: number, col: number): boolean;
  }
}

declare function qrcode(typeNumber: number, errorCorrectionLevel: qrcode.ErrorCorrection): qrcode.QRCode;

export = qrcode;
