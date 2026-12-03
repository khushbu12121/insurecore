import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env';

/**
 * Object storage adapter with an S3-like interface (putObject/getObject/deleteObject).
 * LocalObjectStorage writes to a private volume that is never served statically — every download goes
 * through the authorised API. Swap for an S3/MinIO implementation by implementing the same interface.
 */
export interface ObjectStorage {
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
  ping(): Promise<boolean>;
}

class LocalObjectStorage implements ObjectStorage {
  constructor(private root: string) {}
  private resolve(key: string) {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Invalid storage key'); // path traversal guard
    return p;
  }
  async putObject(key: string, body: Buffer) {
    const p = this.resolve(key);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, body, { mode: 0o600 });
  }
  getObject(key: string) { return fs.readFile(this.resolve(key)); }
  async deleteObject(key: string) { await fs.rm(this.resolve(key), { force: true }); }
  async ping() { await fs.mkdir(this.root, { recursive: true }); return true; }
}

export const storage: ObjectStorage = new LocalObjectStorage(path.resolve(env.STORAGE_DIR));
