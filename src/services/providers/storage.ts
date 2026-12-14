import { mkdir, writeFile, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env';

export interface StorageProvider {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

/** Local private-filesystem storage for dev. Prod swaps in an S3 provider behind this interface. */
class LocalStorageProvider implements StorageProvider {
  private root = path.resolve(env.STORAGE_DIR);
  private full(key: string): string {
    const safe = key.replace(/\.\./g, '').replace(/^\/+/, '');
    return path.join(this.root, safe);
  }
  async put(key: string, data: Buffer): Promise<void> {
    const full = this.full(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, data);
  }
  async get(key: string): Promise<Buffer> {
    return readFile(this.full(key));
  }
  async remove(key: string): Promise<void> {
    await unlink(this.full(key)).catch(() => undefined);
  }
}

export const storage: StorageProvider = new LocalStorageProvider();
