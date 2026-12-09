import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isTimezone } from './campaigns.ts';
import type { InstagramLogin } from './instagram.ts';

export interface FontFace {
  family: string;
  /** Path under /brand/, e.g. "/brand/MyFont.woff2". */
  src: string;
  weight?: string;
  style?: string;
}

export interface Theme {
  colors: {
    background: string;
    surface: string;
    text: string;
    mutedText: string;
    accent: string;
    accentText: string;
    /** Ticket colours, used in turn for the admin cards and the stage ticket. */
    tickets: string[];
    confetti: string[];
  };
  fontFamily: string;
  displayFontFamily: string;
  fontFaces: FontFace[];
  logo: { src: string; alt: string } | null;
  text: {
    intro: string;
    startHint: string;
    rolling: string;
    winnerIntro: string;
    winnerOutro: string;
    noWinner: string;
  };
}

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  brandDir: string;
  entrySecret: string;
  encryptionKey: Buffer;
  adminPassword: string;
  entryRateLimitPerMinute: number;
  trustProxy: boolean;
  /** The old TIMEZONE setting, if still set and valid: given once to campaigns made before timezones moved to the form. */
  legacyTimezone: string | undefined;
  instagram: {
    /** Which "API setup" the Meta app uses: unified login (apps made since late 2026) or Instagram login. */
    login: InstagramLogin;
    accessToken: string | undefined;
    userId: string;
    apiVersion: string;
  };
  /** The look shared by every campaign (fonts, logo, stage text); each campaign picks its own colours. */
  theme: Theme;
  /** Whether THEME_FILE was set, so campaigns can use its colours too. */
  hasThemeFile: boolean;
  /** Who runs the giveaways, for the /privacy page. Null when not set: then there's no page. */
  privacy: Privacy | null;
  /** Settings that are set but no longer read, to mention at startup. */
  warnings: string[];
}

export interface Privacy {
  /** The person or business responsible for the giveaways' data. */
  operator: string;
  /** An email address or an https:// link where people can reach them. */
  contact: string;
}

export type { InstagramLogin };

export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

export const DEFAULT_THEME: Theme = {
  colors: {
    background: '#f2eefa',
    surface: '#e2daf3',
    text: '#2d2340',
    mutedText: '#5e5373',
    accent: '#ff8ab3',
    accentText: '#2d2340',
    tickets: ['#ffe0ea', '#d5f2e4', '#fff0bd', '#e2dcff', '#d5ebfb'],
    confetti: ['#ff8ab3', '#7fd9b0', '#ffd45c', '#a996ff', '#7cc4f0'],
  },
  // Gabarito ships with the tool (public/gabarito-*.woff2), so it needs no fontFaces entry.
  fontFamily: '"Gabarito", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  displayFontFamily: '"Gabarito", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontFaces: [],
  logo: null,
  text: {
    intro: 'Who wins?',
    startHint: 'Press space or tap to draw',
    rolling: 'Drawing a winner…',
    winnerIntro: 'And the winner is',
    winnerOutro: 'Check your DMs!',
    noWinner: 'No eligible entries yet',
  },
};

// Colours end up in a generated stylesheet, so only plain colour syntax is allowed.
const COLOR = /^(#[0-9a-fA-F]{3,8}|(rgb|hsl)a?\([\d\s.,%/]+\)|[a-zA-Z]+)$/;
const FONT_FAMILY = /^[\w\s,'"-]+$/;
const BRAND_PATH = /^\/brand\/[\w.-]+$/;
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const MAX_OPERATOR_LENGTH = 120;

type Env = Record<string, string | undefined>;

const CAMPAIGN_VARIABLES = [
  'ENTRIES_OPEN_AT',
  'ENTRIES_CLOSE_AT',
  'DELETE_DATA_AT',
  'ENTRY_PASSWORDS',
  'MIN_MENTIONS',
  'EXCLUDED_HANDLES',
  'INCLUDE_REPLIES',
  'TIMEZONE',
];

export function loadConfig(env: Env = process.env): Config {
  const problems: string[] = [];

  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) problems.push(`${name} is required`);
    return value ?? '';
  };

  const int = (name: string, fallback: number, min: number, max: number): number => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} must be a whole number from ${min} to ${max}`);
      return fallback;
    }
    return n;
  };

  const bool = (name: string, fallback: boolean): boolean => {
    const raw = env[name]?.trim().toLowerCase();
    if (!raw) return fallback;
    if (['1', 'true', 'yes'].includes(raw)) return true;
    if (['0', 'false', 'no'].includes(raw)) return false;
    problems.push(`${name} must be true or false`);
    return fallback;
  };

  const entrySecret = required('ENTRY_SECRET');
  if (entrySecret && entrySecret.length < 32) {
    problems.push('ENTRY_SECRET must be at least 32 characters (run `npm run secrets`)');
  }

  const rawKey = required('ENCRYPTION_KEY');
  let encryptionKey = Buffer.alloc(0);
  if (rawKey) {
    encryptionKey = /^[0-9a-fA-F]{64}$/.test(rawKey)
      ? Buffer.from(rawKey, 'hex')
      : Buffer.from(rawKey, 'base64');
    if (encryptionKey.length !== 32) {
      problems.push('ENCRYPTION_KEY must be 32 bytes, as 64 hex characters or base64 (run `npm run secrets`)');
    }
  }

  const adminPassword = required('ADMIN_PASSWORD');
  if (adminPassword && adminPassword.length < 12) {
    problems.push('ADMIN_PASSWORD must be at least 12 characters');
  }

  // Campaign settings moved to the admin pages (one form per campaign).
  const warnings = CAMPAIGN_VARIABLES.filter((name) => env[name]?.trim()).map(
    (name) => `${name} is no longer used: set it per campaign in the admin pages instead`,
  );

  const apiVersion = env.INSTAGRAM_API_VERSION?.trim() ?? '';
  if (apiVersion && !/^v\d+\.\d+$/.test(apiVersion)) {
    problems.push('INSTAGRAM_API_VERSION must look like v23.0, or be left empty');
  }

  const login = (env.INSTAGRAM_LOGIN?.trim().toLowerCase() || 'unified') as InstagramLogin;
  if (login !== 'unified' && login !== 'instagram') {
    problems.push('INSTAGRAM_LOGIN must be unified or instagram');
  }

  const oldTimezone = env.TIMEZONE?.trim();
  const legacyTimezone = oldTimezone && isTimezone(oldTimezone) ? oldTimezone : undefined;

  const privacy = readPrivacy(env, problems);

  let theme = DEFAULT_THEME;
  const themeFile = env.THEME_FILE?.trim();
  if (themeFile) {
    try {
      theme = mergeTheme(JSON.parse(readFileSync(resolve(themeFile), 'utf8')), problems, warnings);
    } catch (err) {
      problems.push(`THEME_FILE could not be read: ${(err as Error).message}`);
    }
  }

  const config: Config = {
    port: int('PORT', 8080, 1, 65535),
    host: env.HOST?.trim() || '0.0.0.0',
    dataDir: resolve(env.DATA_DIR?.trim() || './data'),
    brandDir: resolve(env.BRAND_DIR?.trim() || './brand'),
    entrySecret,
    encryptionKey,
    adminPassword,
    entryRateLimitPerMinute: int('ENTRY_RATE_LIMIT_PER_MINUTE', 120, 1, 10_000),
    trustProxy: bool('TRUST_PROXY', false),
    legacyTimezone,
    instagram: {
      login,
      accessToken: env.INSTAGRAM_ACCESS_TOKEN?.trim() || undefined,
      userId: env.INSTAGRAM_USER_ID?.trim() || 'me',
      apiVersion,
    },
    theme,
    hasThemeFile: Boolean(themeFile),
    privacy,
    warnings,
  };

  if (problems.length) throw new ConfigError(problems);
  return config;
}

/** Both settings or neither: the page must say who is responsible and how to reach them. */
function readPrivacy(env: Env, problems: string[]): Privacy | null {
  const operator = env.PRIVACY_OPERATOR?.trim() ?? '';
  const contact = env.PRIVACY_CONTACT?.trim() ?? '';
  if (!operator && !contact) return null;
  if (!operator) problems.push('PRIVACY_OPERATOR is required with PRIVACY_CONTACT: your name or your business’s name');
  else if (operator.length > MAX_OPERATOR_LENGTH) problems.push(`PRIVACY_OPERATOR must be ${MAX_OPERATOR_LENGTH} characters or fewer`);
  if (!contact) problems.push('PRIVACY_CONTACT is required with PRIVACY_OPERATOR: an email address or an https:// link');
  else if (!isContact(contact)) problems.push('PRIVACY_CONTACT must be an email address or an https:// link');
  return { operator, contact };
}

function isContact(value: string): boolean {
  if (EMAIL.test(value)) return true;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function mergeTheme(input: unknown, problems: string[], warnings: string[]): Theme {
  if (!isObject(input)) {
    problems.push('THEME_FILE must contain a JSON object');
    return DEFAULT_THEME;
  }
  const t = structuredClone(DEFAULT_THEME);

  if (input.campaignName !== undefined) {
    warnings.push('THEME_FILE campaignName is no longer used: name each campaign in the admin pages instead');
  }

  if (isObject(input.colors)) {
    for (const key of ['background', 'surface', 'text', 'mutedText', 'accent', 'accentText'] as const) {
      const value = input.colors[key];
      if (value === undefined) continue;
      if (typeof value === 'string' && COLOR.test(value)) t.colors[key] = value;
      else problems.push(`theme colors.${key} is not a plain colour value`);
    }
    for (const key of ['tickets', 'confetti'] as const) {
      const list = input.colors[key];
      if (list === undefined) continue;
      if (Array.isArray(list) && list.length > 0 && list.every((c) => typeof c === 'string' && COLOR.test(c))) {
        t.colors[key] = list as string[];
      } else {
        problems.push(`theme colors.${key} must be a non-empty list of colours`);
      }
    }
  }

  for (const key of ['fontFamily', 'displayFontFamily'] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value === 'string' && FONT_FAMILY.test(value)) t[key] = value;
    else problems.push(`theme ${key} contains characters that aren't allowed`);
  }

  if (input.fontFaces !== undefined) {
    if (!Array.isArray(input.fontFaces)) {
      problems.push('theme fontFaces must be a list');
    } else {
      t.fontFaces = [];
      for (const face of input.fontFaces) {
        if (
          isObject(face) &&
          typeof face.family === 'string' &&
          FONT_FAMILY.test(face.family) &&
          typeof face.src === 'string' &&
          BRAND_PATH.test(face.src) &&
          (face.weight === undefined || (typeof face.weight === 'string' && /^\d{3}( \d{3})?$/.test(face.weight))) &&
          (face.style === undefined || face.style === 'normal' || face.style === 'italic')
        ) {
          t.fontFaces.push({
            family: face.family,
            src: face.src,
            ...(face.weight ? { weight: face.weight as string } : {}),
            ...(face.style ? { style: face.style as string } : {}),
          });
        } else {
          problems.push('theme fontFaces entries need a family, a src under /brand/, and an optional weight ("400" or "200 800") and style');
        }
      }
    }
  }

  if (input.logo === null) {
    t.logo = null;
  } else if (input.logo !== undefined) {
    if (isObject(input.logo) && typeof input.logo.src === 'string' && BRAND_PATH.test(input.logo.src)) {
      t.logo = { src: input.logo.src, alt: typeof input.logo.alt === 'string' ? input.logo.alt : '' };
    } else {
      problems.push('theme logo must be null or { "src": "/brand/<file>", "alt": "…" }');
    }
  }

  if (isObject(input.text)) {
    for (const key of Object.keys(t.text) as (keyof Theme['text'])[]) {
      const value = input.text[key];
      if (value === undefined) continue;
      if (typeof value === 'string') t.text[key] = value;
      else problems.push(`theme text.${key} must be a string`);
    }
  }

  return t;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
