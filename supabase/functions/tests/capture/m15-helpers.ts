// What the M15 function tests share: a phone with a capture token, and a picture as the share card sends one.
import { backend, CAPTURE_TOKEN, sha256, shot, USER_A } from './backend.ts';

/** A real JPEG of 16 by 24 pixels and 636 bytes, as base64: the server looks at what a thumbnail is before it keeps it. */
export const THUMB =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAYABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCSiiivBPbCiiigD//Z';
export const THUMB_BYTES = 636;
/** The phone whose capture token the tests use. */
export const DEVICE = 'd0000001-0000-4000-8000-000000000000';

export const picture = (over: Record<string, unknown> = {}) => shot({ type: 'photo', original: { name: 'IMG_0412.jpg', mime: 'image/jpeg', bytes: 412_345, width: 1536, height: 2048 }, thumb: THUMB, ...over });

export async function withPhone(options: Parameters<typeof backend>[0] = {}) {
  const b = backend(options);
  b.tables.devices.push({ id: DEVICE, user_id: USER_A, capture_token_hash: await sha256(CAPTURE_TOKEN), last_used_at: null });
  return b;
}
export const storageCalls = (b: ReturnType<typeof backend>) => b.calls.filter((call) => new URL(call.request.url).pathname.startsWith('/storage/v1/'));
