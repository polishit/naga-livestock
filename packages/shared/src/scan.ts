/* No imports: used by schemas.ts too. */

/**
 * QR codes. A printed QR holds a link (https://<site>/s/<code>), so any phone camera opens the
 * system; the scanner inside the system reads the code at the end of the link.
 *   - an animal:        its Animal ID (NC-C-0001) or its QR ear tag (QT-000001)
 *   - an owner:         the owner number (OWN-0001)
 *   - a blank QR tag:   a QT- number printed before the animal is registered
 */
export const QR_TAG_PREFIX = 'QT';
export const qrTagCode = (n: number) => `${QR_TAG_PREFIX}-${String(n).padStart(6, '0')}`;
export const isQrTagCode = (s: string) => /^QT-\d{6}$/.test(s);

/** The link printed in a QR code. */
export const qrLink = (origin: string, code: string) =>
  `${origin.replace(/\/$/, '')}/s/${encodeURIComponent(code)}`;

/**
 * What was scanned or typed, cleaned up: the code at the end of a QR link, without spaces;
 * ear tags and IDs in capitals. RFID chip numbers are left as they are (they are digits).
 */
export function scanCode(raw: string | null | undefined): string {
  let s = String(raw ?? '').trim();
  const m = s.match(/\/s\/([^/?#\s]+)/);
  if (m) {
    try {
      s = decodeURIComponent(m[1]);
    } catch {
      s = m[1];
    }
  }
  s = s.trim();
  // "qt 000123", "QT000123" → "QT-000123"
  const t = s.toUpperCase().replace(/\s+/g, '');
  const tag = t.match(/^QT-?(\d{1,6})$/);
  if (tag) return qrTagCode(Number(tag[1]));
  return s;
}
