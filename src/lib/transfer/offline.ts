import { api, ApiError } from '../api';
import {
  loadDeviceKey,
  newFileKey,
  openFile,
  openKey,
  sealedSize,
  sealFile,
  sealKey,
  type Letter,
} from './seal';
import type { BinarySource } from './types';

/**
 * Why a stored file did not go through:
 * - `off`: this server has nowhere to keep files
 * - `connection`: worth trying again, nothing is lost
 * - `damaged`: it will never open
 * - `refused`: anything else, and the message says what
 */
export type OfflineTrouble = 'off' | 'connection' | 'damaged' | 'refused';

export class OfflineError extends Error {
  readonly trouble: OfflineTrouble;

  constructor(trouble: OfflineTrouble, message: string) {
    super(message);
    this.name = 'OfflineError';
    this.trouble = trouble;
  }
}

export interface OfflineHooks {
  signal: AbortSignal;
  onProgress: (bytes: number) => void;
}

/** The route through storage, as the transfer controller sees it. */
export interface OfflineRoute {
  send(letter: Letter, file: BinarySource, hooks: OfflineHooks): Promise<{ expiresAtMs: number }>;
  receive(letter: Letter, hooks: OfflineHooks): Promise<Uint8Array>;
}

export type OfflineApi = Pick<
  typeof api,
  'putDeviceKey' | 'deviceKeysOf' | 'startOffline' | 'completeOffline' | 'collectOffline'
>;

export type Put = (url: string, body: Blob, hooks: OfflineHooks) => Promise<void>;

/** `fetch` cannot say how much of an upload has gone. This can. */
const putWithProgress: Put = (url, body, { signal, onProgress }) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const stop = () => request.abort();
    // The presigned URL is a credential: never put it in a console message.
    const detail = () => request.responseText.trim().replace(/\s+/g, ' ').slice(0, 240);
    const rejected = () => {
      const status = request.status;
      const suffix = detail() ? `: ${detail()}` : '';
      const message = `B2 upload was rejected (HTTP ${status}${suffix}). Check the bucket CORS rule and B2 application-key permissions.`;
      console.error('[courier] offline storage upload rejected', { status, statusText: request.statusText, detail: detail() });
      reject(new OfflineError('refused', message));
    };
    const blocked = () => {
      const message = 'B2 upload was blocked before Courier could read a response. Check the bucket S3 CORS rule, B2 application-key permissions, and your network.';
      console.error('[courier] offline storage upload blocked', { status: request.status, statusText: request.statusText });
      reject(new OfflineError('connection', message));
    };
    request.open('PUT', url);
    request.upload.onprogress = (event) => onProgress(event.loaded);
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : rejected());
    request.onerror = blocked;
    request.onabort = () => reject(signal.reason);
    request.onloadend = () => signal.removeEventListener('abort', stop);
    signal.addEventListener('abort', stop);
    request.send(body);
  });

function explain(err: unknown): unknown {
  if (!(err instanceof ApiError)) return err;
  if (err.status === 503) return new OfflineError('off', err.message);
  if (err.status === 0 || err.status >= 500) return new OfflineError('connection', 'Courier could not reach the server.');
  return new OfflineError('refused', err.message);
}

export class OfflineDelivery implements OfflineRoute {
  private readonly userId: string;
  private readonly api: OfflineApi;
  private readonly put: Put;
  private readonly retryAfterMs: number;

  constructor(options: { userId: string; api?: OfflineApi; put?: Put; retryAfterMs?: number }) {
    this.userId = options.userId;
    this.api = options.api ?? api;
    this.put = options.put ?? putWithProgress;
    this.retryAfterMs = options.retryAfterMs ?? 1500;
  }

  /** Lets others seal files for this device. Needed once, harmless to repeat. */
  async register(): Promise<void> {
    const { public_key } = await loadDeviceKey(this.userId);
    await this.api.putDeviceKey(public_key);
  }

  async send(letter: Letter, file: BinarySource, hooks: OfflineHooks): Promise<{ expiresAtMs: number }> {
    try {
      const { keys } = await this.api.deviceKeysOf(letter.recipientId);
      if (keys.length === 0) {
        throw new OfflineError(
          'refused',
          'They are offline, and have not opened a version of Courier that can hold files for them.',
        );
      }
      const fileKey = newFileKey();
      const sealed_size = sealedSize(file.size);
      // Asked first, so a refusal comes before the work and not after it.
      const { upload_url } = await this.api.startOffline({
        transfer_id: letter.transferId,
        to_user: letter.recipientId,
        file_name: letter.fileName,
        file_size: file.size,
        mime_type: file.type || undefined,
        sealed_size,
        sealed_keys: await Promise.all(keys.map((key) => sealKey(fileKey, key, letter))),
      });
      const sealed = await sealFile(file, fileKey, hooks.signal);
      await this.put(upload_url, sealed, {
        signal: hooks.signal,
        onProgress: (sent) => hooks.onProgress(Math.floor((sent / sealed_size) * file.size)),
      });
      return { expiresAtMs: await this.complete(letter.transferId, hooks.signal) };
    } catch (err) {
      throw explain(err);
    }
  }

  /** The bytes are all there by now. A hiccup must not waste the upload. */
  private async complete(transferId: string, signal: AbortSignal): Promise<number> {
    for (let left = 2; ; left -= 1) {
      signal.throwIfAborted();
      try {
        return (await this.api.completeOffline(transferId)).expires_at_ms;
      } catch (err) {
        const passing = err instanceof ApiError && (err.status === 0 || err.status >= 500);
        if (!passing || left === 0) throw err;
        await new Promise((resolve) => setTimeout(resolve, this.retryAfterMs));
      }
    }
  }

  async receive(letter: Letter, hooks: OfflineHooks): Promise<Uint8Array> {
    let stored;
    try {
      stored = await this.api.collectOffline(letter.transferId);
    } catch (err) {
      throw explain(err);
    }
    const device = await loadDeviceKey(this.userId);
    const sealed = stored.sealed_keys.find((key) => key.key_id === device.key_id);
    if (!sealed) {
      throw new OfflineError('refused', 'This file was sealed for another of your devices. Open it there.');
    }
    const damaged = () => new OfflineError('damaged', 'The file was damaged in storage. Ask for it again.');
    const fileKey = await openKey(sealed, device, letter).catch(() => {
      throw damaged();
    });
    try {
      const response = await fetch(stored.download_url, { signal: hooks.signal });
      if (!response.ok || !response.body) throw new Error(`storage answered ${response.status}`);
      return await openFile(response.body, fileKey, letter.fileSize, hooks.onProgress);
    } catch (err) {
      if (hooks.signal.aborted) throw hooks.signal.reason;
      // Only a failed check of the contents throws this.
      if ((err as Error).name === 'OperationError') throw damaged();
      throw new OfflineError('connection', 'The download broke off. The file is still waiting in your Inbox.');
    }
  }
}
