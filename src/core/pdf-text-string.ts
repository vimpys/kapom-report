/**
 * A PDF text string as UTF-16BE bytes, one char per byte — the form jsPDF's encryptor needs. It works
 * on single bytes, and jsPDF encrypts before it encodes, so any character past U+00FF would otherwise
 * be mangled in a password-protected document.
 */
export function toUtf16Bytes(text: string): string {
  let bytes = '\u00fe\u00ff';
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    bytes += String.fromCharCode(unit >> 8, unit & 0xff);
  }

  return bytes;
}
