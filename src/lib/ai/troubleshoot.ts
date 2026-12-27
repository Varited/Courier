export interface TroubleshootingAdvice {
  summary: string;
  action: string;
}

/**
 * Translates raw WebRTC, ICE/TURN, Backblaze B2, CORS, HTTP, and firewall errors
 * into clear, actionable advice for normal users.
 */
export function explainTransferError(rawError: string): TroubleshootingAdvice {
  const err = rawError.toLowerCase();

  if (err.includes('cors') || err.includes('blocked before courier could read')) {
    return {
      summary: 'Offline storage blocked the upload (CORS policy).',
      action: 'Allow PUT, GET, and HEAD from * on your B2/S3 bucket CORS rule, then retry.',
    };
  }
  if (err.includes('403') || err.includes('signaturedoesnotmatch') || err.includes('forbidden')) {
    return {
      summary: 'Offline storage rejected the server credentials (403 Forbidden).',
      action: 'Check that S3_ACCESS_KEY and S3_SECRET_KEY are a non-master bucket key with Read/Write access.',
    };
  }
  if (err.includes('400') || err.includes('bad request')) {
    return {
      summary: 'Offline storage rejected the request format (400 Bad Request).',
      action: 'Confirm S3_ACCESS_KEY and S3_SECRET_KEY are not swapped and S3_ENDPOINT matches the bucket region.',
    };
  }
  if (err.includes('413') || err.includes('too large') || err.includes('limit')) {
    return {
      summary: 'This file is larger than the server offline storage limit (1 GB).',
      action: 'Send directly while both devices are online, compress it, or raise OFFLINE_MAX_FILE_MB.',
    };
  }
  if (err.includes('firewall') || err.includes('blocked by')) {
    return {
      summary: 'Courier Firewall stopped this file because it looks risky.',
      action: 'Inspect the file details first. Only accept if you trust the sender and change Settings → Security if needed.',
    };
  }
  if (err.includes('turn') || err.includes('relay')) {
    return {
      summary: 'A strict network blocked direct connection and the relay could not complete.',
      action: 'Wait for your recipient to go offline so it seals to storage, or try a different Wi-Fi/hotspot.',
    };
  }
  if (err.includes('ice') || err.includes('connection dropped') || err.includes('timeout')) {
    return {
      summary: 'The network path dropped mid-transfer.',
      action: 'Click Resume to pick up cleanly without starting over.',
    };
  }
  if (err.includes('cannot reach') || err.includes('signaling') || err.includes('offline')) {
    return {
      summary: 'Courier could not reach the signaling server.',
      action: 'Check your internet connection (or wait ~30s if the free server is waking up), then retry.',
    };
  }
  if (err.includes('sha-256') || err.includes('checksum') || err.includes('mismatch')) {
    return {
      summary: 'The downloaded bytes did not match the sender checksum.',
      action: 'Courier discarded the corrupted file for safety — ask the sender to resend.',
    };
  }
  return {
    summary: rawError || 'The transfer stopped unexpectedly.',
    action: 'Click Resume or resend the file once both devices have a steady connection.',
  };
}
