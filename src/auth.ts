import { randomToken, safeEqual } from './crypto.ts';
import { RateLimiter } from './rate-limit.ts';

export const SESSION_COOKIE = 'giveaway_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

/** One admin password, sessions kept in memory (a restart signs you out). */
export class AdminAuth {
  private readonly password: string;
  private readonly sessions = new Map<string, number>();
  private readonly loginLimiter = new RateLimiter(LOGIN_ATTEMPTS, LOGIN_WINDOW_MS);

  constructor(password: string) {
    this.password = password;
  }

  /** Returns a session token, 'rate_limited', or null for a wrong password. */
  login(attempt: string, ip: string, nowMs: number): string | 'rate_limited' | null {
    if (!this.loginLimiter.hit(ip, nowMs)) return 'rate_limited';
    if (!safeEqual(attempt, this.password)) return null;
    this.loginLimiter.reset(ip);
    const token = randomToken(32);
    this.sessions.set(token, nowMs + SESSION_TTL_MS);
    return token;
  }

  isValid(token: string | undefined, nowMs: number): boolean {
    if (!token) return false;
    const expires = this.sessions.get(token);
    if (expires === undefined) return false;
    if (expires <= nowMs) {
      this.sessions.delete(token);
      return false;
    }
    return true;
  }

  logout(token: string | undefined): void {
    if (token) this.sessions.delete(token);
  }

  static cookie(token: string, secure: boolean): string {
    return [
      `${SESSION_COOKIE}=${token}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${SESSION_TTL_MS / 1000}`,
      ...(secure ? ['Secure'] : []),
    ].join('; ');
  }

  static clearCookie(secure: boolean): string {
    return [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0', ...(secure ? ['Secure'] : [])].join('; ');
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
