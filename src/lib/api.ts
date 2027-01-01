import type { AppConfig, ArtItem } from '../types';

interface ApiBaseResponse {
  ok: boolean;
  error?: string;
}

interface ListResponse extends ApiBaseResponse {
  items: ArtItem[];
}

interface UploadResponse extends ApiBaseResponse {
  id: string;
  fileId: string;
  thumbId: string;
  fileName?: string;
  createdAt?: string;
}

interface GetThumbsResponse extends ApiBaseResponse {
  thumbs: Record<string, string>;
}

interface GetFullResponse extends ApiBaseResponse {
  dataUrl: string;
  driveUrl: string;
}

interface UpdateMetaResponse extends ApiBaseResponse {
  item: ArtItem;
}

interface BulkAssignBoxResponse extends ApiBaseResponse {
  updatedIds: string[];
  box: string;
}

interface ReplaceImageResponse extends ApiBaseResponse {
  id: string;
  fileId: string;
  thumbId: string;
}

interface DeleteResponse extends ApiBaseResponse {
  id: string;
}

export interface UploadPayload {
  id: string;
  kid: string;
  box: string;
  date: string;
  title: string;
  dominantHex: string;
  hue: number;
  saturation: number;
  lightness: number;
  fullBase64: string;
  thumbBase64: string;
}

export interface UpdateMetaPayload {
  id: string;
  kid?: string;
  box?: string;
  date?: string;
  title?: string;
}

export interface ReplaceImagePayload {
  id: string;
  fullBase64: string;
  thumbBase64: string;
}

export interface BulkAssignBoxPayload {
  ids: string[];
  box: string;
}

/**
 * Sends a CORS-preflight-free POST request to the Google Apps Script Web App.
 * MUST always use method: 'POST', Content-Type: 'text/plain;charset=utf-8', and redirect: 'follow'.
 */
async function postAppsScript<T extends ApiBaseResponse>(
  config: Pick<AppConfig, 'apiUrl' | 'passcode'>,
  action: string,
  payload: Record<string, unknown> = {}
): Promise<T> {
  const url = config.apiUrl.trim();
  if (!url) {
    throw new Error('Apps Script Web App URL is not configured.');
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      body: JSON.stringify({
        passcode: config.passcode,
        action,
        ...payload,
      }),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    throw new Error(`Could not reach Apps Script backend (${msg}).`);
  }

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Server returned HTTP ${response.status}`);
  }

  let parsed: T;
  try {
    parsed = JSON.parse(text) as T;
  } catch {
    throw new Error(
      'Unexpected non-JSON response from Apps Script. Check your Web App URL and "Who has access: Anyone" setting.'
    );
  }

  if (!parsed.ok) {
    throw new Error(parsed.error || `Action "${action}" failed.`);
  }

  return parsed;
}

export async function apiPing(
  config: Pick<AppConfig, 'apiUrl' | 'passcode'>
): Promise<void> {
  await postAppsScript<ApiBaseResponse>(config, 'ping');
}

export async function apiList(
  config: Pick<AppConfig, 'apiUrl' | 'passcode'>
): Promise<ArtItem[]> {
  const res = await postAppsScript<ListResponse>(config, 'list');
  return Array.isArray(res.items) ? res.items : [];
}

export async function apiUpload(
  config: Pick<AppConfig, 'apiUrl' | 'passcode'>,
  payload: UploadPayload
): Promise<UploadResponse> {
  return postAppsScript<UploadResponse>(config, 'upload', { ...payload });
}

export async function apiGetThumbs(
  config: Pick<AppConfig, 'apiUrl' | 'passcode'>,
  ids: string[]
): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const res = await postAppsScript<GetThumbsResponse>(config, 'getThumbs', {
    ids: ids.slice(0, 15),
  });
  return res.thumbs || {};
}

export async function apiGetFull(
  config: Pick<AppConfig, 'apiUrl' | 'passcode'>,
  fileId: string
): Promise<{ dataUrl: string; driveUrl: string }> {
  const res = await postAppsScript<GetFullResponse>(config, 'getFull', { fileId });
  return { dataUrl: res.dataUrl, driveUrl: res.driveUrl };
}

export async function apiUpdateMeta(
  config: Pick<AppConfig, 'apiUrl' | 'passcode'>,
  payload: UpdateMetaPayload
): Promise<ArtItem> {
  const res = await postAppsScript<UpdateMetaResponse>(config, 'updateMeta', { ...payload });
  return res.item;
}

export async function apiBulkAssignBox(
  config: Pick<AppConfig, 'apiUrl' | 'passcode'>,
  payload: BulkAssignBoxPayload
): Promise<{ updatedIds: string[]; box: string }> {
  const res = await postAppsScript<BulkAssignBoxResponse>(config, 'bulkAssignBox', {
    ...payload,
  });
  return {
    updatedIds: Array.isArray(res.updatedIds) ? res.updatedIds : [],
    box: typeof res.box === 'string' ? res.box : payload.box,
  };
}

export async function apiReplaceImage(
  config: Pick<AppConfig, 'apiUrl' | 'passcode'>,
  payload: ReplaceImagePayload
): Promise<{ id: string; fileId: string; thumbId: string }> {
  const res = await postAppsScript<ReplaceImageResponse>(config, 'replaceImage', {
    ...payload,
  });
  return { id: res.id, fileId: res.fileId, thumbId: res.thumbId };
}

export async function apiDelete(
  config: Pick<AppConfig, 'apiUrl' | 'passcode'>,
  id: string
): Promise<void> {
  await postAppsScript<DeleteResponse>(config, 'delete', { id });
}

export function getDriveViewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}
