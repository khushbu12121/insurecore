import crypto from 'node:crypto';
import { env } from '../config/env';

const key = Buffer.from(env.FIELD_ENCRYPTION_KEY, 'hex');

/** AES-256-GCM field encryption for sensitive values (national ID). Output: iv.tag.ciphertext (base64). */
export function encryptField(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}
export function decryptField(payload: string): string {
  const [iv, tag, enc] = payload.split('.').map((p) => Buffer.from(p, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}
export const sha256 = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
export const hmacSha256 = (secret: string, data: string) => crypto.createHmac('sha256', secret).update(data).digest('hex');
export function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a); const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}
export function randomCode(len: number) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(len);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}
export const maskEmail = (e: string) => e.replace(/^(.{2}).*(@.*)$/, '$1***$2');
export const maskPhone = (p: string) => p.replace(/.(?=.{3})/g, '•');
