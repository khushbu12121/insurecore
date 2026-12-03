import type { Role } from '../middleware/auth';
declare global {
  namespace Express {
    interface Request {
      user?: { id: string; role: Role; email: string; name: string };
      rawBody?: Buffer;
    }
  }
}
export {};
