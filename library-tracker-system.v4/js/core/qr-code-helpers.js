/**
 * QR helpers for the digital library card (flowchart 1.5) and staff desk scanning.
 * html5-qrcode is loaded in the page <head> of pages that scan.
 *
 * QR text format: "LTS|<library_card_code>"  e.g. "LTS|LC-4F9A1C2B7D3E8A10"
 * The card code is stored in public.profiles.library_card_code ("Associate QR Code with User Profile").
 * Staff can also type a Student/Staff ID instead of scanning.
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { openModal, showToast } from './user-interface-helpers.js';

const QR_CODE_PREFIX = 'LTS';

/** Text placed inside the QR code for a library card */
export function buildLibraryCardQrText(libraryCardCode) {
  return `${QR_CODE_PREFIX}|${libraryCardCode}`;
}

/**
 * Read scanned or typed text. Returns { libraryCardCode } for a card QR, or { libraryIdentifier } for a typed ID.
 * (Older cards used "LTS|<ID>|<time>"; those are read as an ID.)
 */
function parseLibraryCardQrText(scannedText) {
  const textParts = String(scannedText || '').trim().split('|');
  if (textParts[0] === QR_CODE_PREFIX && textParts[1]) {
    const scannedValue = textParts[1].toUpperCase();
    return scannedValue.startsWith('LC-') ? { libraryCardCode: scannedValue } : { libraryIdentifier: scannedValue };
  }
  return { libraryIdentifier: textParts[0].toUpperCase() };
}

/**
 * Flowchart 1.5 (Student chart, staff side): Staff Scans QR Code? Yes → Retrieve Linked User Account.
 * Returns the linked profile, or null when no account matches. Staff can read every profile (RLS).
 */
export async function retrieveLinkedUserAccount(scannedText) {
  const { libraryCardCode, libraryIdentifier } = parseLibraryCardQrText(scannedText);
  let profileQuery = supabaseClient.from('profiles').select('*');
  profileQuery = libraryCardCode ? profileQuery.eq('library_card_code', libraryCardCode) : profileQuery.eq('library_identifier', libraryIdentifier);
  const { data: linkedProfile, error } = await profileQuery.maybeSingle();
  if (error) throw error;
  return linkedProfile;
}

/**
 * Scanned card (or typed ID) → the Student/Staff ID of that account, e.g. "S2026001".
 * Returns null when no account matches. Use this wherever an ID box is filled from a scan.
 */
export async function getLibraryIdentifierFromScan(scannedText) {
  const linkedProfile = await retrieveLinkedUserAccount(scannedText);
  return linkedProfile?.library_identifier || null;
}

/**
 * Start the camera scanner inside the element with id `scannerElementId`.
 * Calls onScan(decodedText) once per new code. Returns an async stop() function.
 */
export async function startQrScanner(scannerElementId, onScan) {
  if (!window.Html5Qrcode) throw new Error('The QR scanner library has not loaded. Check your internet connection.');
  const qrScanner = new window.Html5Qrcode(scannerElementId);
  let lastScannedText = '';
  let lastScanTime = 0;

  await qrScanner.start(
    { facingMode: 'environment' }, // back camera on phones
    { fps: 10, qrbox: { width: 220, height: 220 } },
    (decodedText) => {
      // ignore the same code repeated within 3 seconds
      if (decodedText === lastScannedText && Date.now() - lastScanTime < 3000) return;
      lastScannedText = decodedText;
      lastScanTime = Date.now();
      onScan(decodedText);
    },
    () => {}, // "no QR found in this frame" — ignore
  );

  return async function stopQrScanner() {
    try { await qrScanner.stop(); qrScanner.clear(); } catch { /* already stopped */ }
  };
}

/**
 * Open a modal with the camera. Calls onResult(decodedText) for the first code read, then closes.
 * Works for library-card QR codes and for book barcodes.
 */
export function openCameraScannerModal({ title = 'Scan code', onResult }) {
  let stopScanner = null;
  const { closeModal } = openModal({
    title,
    bodyHtml: '<div id="modal-qr-scanner-area" class="qr-scanner-area" aria-label="Camera preview"></div><p class="form-help" style="margin-top:0.75rem;text-align:center">Hold the code steady inside the square.</p>',
    onClose: () => stopScanner?.(),
  });
  startQrScanner('modal-qr-scanner-area', (decodedText) => {
    onResult(decodedText);
    closeModal();
  }).then((stopFunction) => { stopScanner = stopFunction; })
    .catch((cameraError) => {
      closeModal();
      showToast(cameraError?.message || 'Could not open the camera. Please type the code instead.', 'error');
    });
}
