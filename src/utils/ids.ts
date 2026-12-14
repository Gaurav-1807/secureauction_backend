import { ulid } from 'ulid';

/** Public, non-enumerable identifier used in URLs and API payloads. */
export function publicId(): string {
  return ulid();
}
