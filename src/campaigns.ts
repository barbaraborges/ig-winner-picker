import type { Config, Theme } from './config.ts';
import { normalizeHandle } from './handles.ts';
import { isPresetName, PRESETS, type CampaignLook } from './presets.ts';

export const MAX_MIN_MENTIONS = 5;
export const MAX_NAME_LENGTH = 80;
/** Campaign ids appear in the entry URL: /api/campaigns/<id>/entries. */
export const CAMPAIGN_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const RESERVED_IDS = new Set(['new']);

export interface Campaign {
  id: string;
  name: string;
  createdAt: Date;
  entriesOpenAt: Date;
  entriesCloseAt: Date;
  deleteDataAt: Date;
  /** IANA timezone the form's dates are typed in and the campaign's pages show, e.g. Europe/Berlin. */
  timezone: string;
  /** How many different people a comment must tag, 0 to 5. */
  minMentions: number;
  /** Handles that can never win (staff, friends…), normalised. */
  excludedHandles: string[];
  includeReplies: boolean;
  /** true: every entry must come with a password. false: entries are a handle only. */
  entryPasswords: boolean;
  look: CampaignLook;
}

export type CampaignSettings = Omit<Campaign, 'id' | 'createdAt'>;

/** The form's raw values, kept as typed so they can be shown back with any errors. */
export interface CampaignFormValues {
  name: string;
  timezone: string;
  entriesOpenAt: string;
  entriesCloseAt: string;
  deleteDataAt: string;
  minMentions: string;
  excludedHandles: string;
  includeReplies: boolean;
  entryPasswords: boolean;
  look: string;
}

export type CampaignField = keyof CampaignFormValues;
export type CampaignErrors = Partial<Record<CampaignField, string>>;

export function formValuesFromCampaign(c: CampaignSettings): CampaignFormValues {
  return {
    name: c.name,
    timezone: c.timezone,
    entriesOpenAt: toLocalInput(c.entriesOpenAt, c.timezone),
    entriesCloseAt: toLocalInput(c.entriesCloseAt, c.timezone),
    deleteDataAt: toLocalInput(c.deleteDataAt, c.timezone),
    minMentions: String(c.minMentions),
    excludedHandles: c.excludedHandles.map((h) => '@' + h).join(', '),
    includeReplies: c.includeReplies,
    entryPasswords: c.entryPasswords,
    look: c.look,
  };
}

/** Sensible starting values for a new campaign: opens at the next full hour, runs a week, deleted two weeks later. */
export function defaultCampaignSettings(now: Date, defaultLook: CampaignLook, timezone: string): CampaignSettings {
  const open = new Date(Math.ceil(now.getTime() / 3_600_000) * 3_600_000);
  const close = new Date(open.getTime() + 7 * 86_400_000);
  return {
    name: '',
    entriesOpenAt: open,
    entriesCloseAt: close,
    deleteDataAt: new Date(close.getTime() + 14 * 86_400_000),
    timezone,
    minMentions: 2,
    excludedHandles: [],
    includeReplies: false,
    entryPasswords: false,
    look: defaultLook,
  };
}

export function readCampaignForm(form: URLSearchParams): CampaignFormValues {
  const text = (name: string) => (form.get(name) ?? '').trim();
  return {
    name: text('name'),
    timezone: text('timezone'),
    entriesOpenAt: text('entriesOpenAt'),
    entriesCloseAt: text('entriesCloseAt'),
    deleteDataAt: text('deleteDataAt'),
    minMentions: text('minMentions'),
    excludedHandles: text('excludedHandles'),
    includeReplies: form.get('includeReplies') === 'on',
    entryPasswords: form.get('entryPasswords') === 'on',
    look: text('look'),
  };
}

export interface ValidateOptions {
  now: Date;
  /** Whether THEME_FILE is set, so 'theme' is a valid look. */
  hasThemeFile: boolean;
  /** When editing: the campaign as it is, and whether anyone has entered yet. */
  existing?: { campaign: Campaign; entryCount: number };
}

/** Checks the form; every problem is reported at once, next to its field. */
export function validateCampaignForm(
  v: CampaignFormValues,
  opts: ValidateOptions,
): { ok: true; settings: CampaignSettings } | { ok: false; errors: CampaignErrors } {
  const errors: CampaignErrors = {};

  if (!v.name) errors.name = 'Give the campaign a name.';
  else if (v.name.length > MAX_NAME_LENGTH) errors.name = `Keep the name to ${MAX_NAME_LENGTH} characters or fewer.`;
  else if (!slugify(v.name)) errors.name = 'Use at least one letter or number in the name.';

  const timezoneOk = isPlaceTimezone(v.timezone);
  if (!timezoneOk) errors.timezone = 'Pick a place from the list, so the dates follow its clock, summer time included.';
  // With no usable timezone the dates are still checked, read as UTC, so every problem shows at once.
  const tz = timezoneOk ? v.timezone : 'UTC';

  const date = (field: 'entriesOpenAt' | 'entriesCloseAt' | 'deleteDataAt'): Date | null => {
    if (!v[field]) {
      errors[field] = 'Pick a date and time.';
      return null;
    }
    const d = fromLocalInput(v[field], tz);
    if (!d) errors[field] = 'Enter a date and time like 2027-01-10 20:00.';
    return d;
  };
  const open = date('entriesOpenAt');
  const close = date('entriesCloseAt');
  const del = date('deleteDataAt');
  if (open && close && open >= close) errors.entriesCloseAt = 'Entries must close after they open.';
  if (close && del && del < close) errors.deleteDataAt = 'Delete the data after entries close, not before.';
  else if (del && del <= opts.now) errors.deleteDataAt = 'Pick a deletion date in the future.';

  let minMentions = 0;
  if (!/^\d+$/.test(v.minMentions) || Number(v.minMentions) > MAX_MIN_MENTIONS) {
    errors.minMentions = `Enter a whole number from 0 to ${MAX_MIN_MENTIONS}.`;
  } else {
    minMentions = Number(v.minMentions);
  }

  const excludedHandles: string[] = [];
  const invalid: string[] = [];
  for (const raw of v.excludedHandles.split(/[\s,]+/)) {
    if (!raw) continue;
    const handle = normalizeHandle(raw);
    if (!handle) invalid.push(raw);
    else if (!excludedHandles.includes(handle)) excludedHandles.push(handle);
  }
  if (invalid.length) errors.excludedHandles = `Not an Instagram handle: ${invalid.join(', ')}`;

  const look = v.look;
  if (!(isPresetName(look) || (look === 'theme' && opts.hasThemeFile))) errors.look = 'Pick one of the colour sets.';

  const existing = opts.existing;
  if (existing && existing.entryCount > 0 && existing.campaign.entryPasswords !== v.entryPasswords) {
    errors.entryPasswords = 'People have already entered, so this can’t change any more.';
  }

  if (Object.keys(errors).length || !open || !close || !del) return { ok: false, errors };
  return {
    ok: true,
    settings: {
      name: v.name,
      entriesOpenAt: open,
      entriesCloseAt: close,
      deleteDataAt: del,
      timezone: v.timezone,
      minMentions,
      excludedHandles,
      includeReplies: v.includeReplies,
      entryPasswords: v.entryPasswords,
      look: look as CampaignLook,
    },
  };
}

/** "Spring Giveaway 2027!" → "spring-giveaway-2027". Empty if nothing usable is left. */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug;
}

/** A free, valid id for a new campaign: its slug, or the slug with -2, -3… */
export function uniqueCampaignId(name: string, taken: (id: string) => boolean): string {
  const base = slugify(name) || 'campaign';
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : `-${n}`;
    const id = base.slice(0, 40 - suffix.length).replace(/-+$/, '') + suffix;
    if (!RESERVED_IDS.has(id) && !taken(id)) return id;
  }
}

/** The theme a campaign's pages use: THEME_FILE's fonts, logo and text, with the campaign's colours. */
export function themeFor(config: Config, campaign: Pick<Campaign, 'look'>): Theme {
  if (campaign.look === 'theme' || !isPresetName(campaign.look)) return config.theme;
  return { ...config.theme, colors: structuredClone(PRESETS[campaign.look].colors) };
}

// ── Dates in the campaign's timezone ────────────────────────────────────────
// <input type="datetime-local"> has no timezone, so the form shows and reads
// wall-clock times in the campaign's timezone, and these helpers convert both ways.

/** True for a timezone name the runtime knows, such as Europe/Berlin or UTC. */
export function isTimezone(value: string): boolean {
  if (!value || !/^[A-Za-z][\w+/-]*$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * True for a place's timezone, like Europe/London. Not UTC, Etc/GMT+3 or EST:
 * they have no summer time, so a campaign's dates would drift from local clocks.
 */
export function isPlaceTimezone(value: string): boolean {
  return isTimezone(value) && value.includes('/') && !value.startsWith('Etc/');
}

/** The server's own timezone: the starting point before any campaign has picked one. */
export function serverTimezone(): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return tz && isTimezone(tz) ? tz : 'UTC';
}

export interface TimezoneOption {
  /** The timezone name stored with the campaign, like Europe/Paris. */
  id: string;
  /** What the form shows, like "(UTC+01:00) Paris". */
  label: string;
}

/**
 * The place that stands for each timezone in the form, most familiar first.
 * Places whose clocks always agree share one entry (Paris covers Berlin, Madrid
 * and Rome), so only the first place of each such group is used.
 */
const PLACES: [id: string, name?: string][] = [
  ['Europe/London'], ['Atlantic/Reykjavik'], ['Europe/Paris'], ['Europe/Athens'], ['Europe/Istanbul'], ['Africa/Lagos'],
  ['Africa/Johannesburg'], ['Africa/Cairo'], ['Africa/Casablanca'], ['Asia/Jerusalem'], ['Asia/Beirut'],
  ['Asia/Tehran'], ['Asia/Dubai'], ['Asia/Kabul'], ['Asia/Karachi'], ['Asia/Kolkata'], ['Asia/Kathmandu'],
  ['Asia/Dhaka'], ['Asia/Yangon'], ['Asia/Bangkok'], ['Asia/Singapore'], ['Asia/Tokyo'],
  ['Australia/Perth'], ['Australia/Darwin'], ['Australia/Adelaide'], ['Australia/Brisbane'], ['Australia/Sydney'],
  ['Pacific/Noumea'], ['Pacific/Fiji'], ['Pacific/Auckland'], ['Pacific/Tongatapu', 'Nukuʻalofa'],
  ['Atlantic/Azores'], ['Atlantic/Cape_Verde'], ['America/Noronha', 'Fernando de Noronha'], ['America/Nuuk'],
  ['America/Sao_Paulo', 'São Paulo'], ['America/Santiago'], ['America/St_Johns', 'St. John’s'],
  ['America/Halifax'], ['America/Caracas'], ['America/New_York'], ['America/Bogota'], ['America/Chicago'],
  ['America/Mexico_City'], ['America/Denver'], ['America/Phoenix'], ['America/Los_Angeles'],
  ['America/Anchorage'], ['Pacific/Honolulu'], ['Pacific/Pago_Pago'],
];

/** The UTC offsets a timezone uses over the coming year, and the days they change. */
function clockOf(timezone: string, from: Date): { key: string; standard: number } {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' });
  let key = '';
  let last = '';
  const steps = new Map<number, number>();
  // Twice a day for a year: enough to tell apart places that change clocks on different days.
  for (let step = 0; step < 730; step++) {
    const name = format.formatToParts(new Date(from.getTime() + step * 43_200_000)).find((p) => p.type === 'timeZoneName')?.value ?? '';
    const m = /([+-])(\d{2}):(\d{2})/.exec(name);
    const offset = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
    steps.set(offset, (steps.get(offset) ?? 0) + 1);
    if (name === last) continue;
    last = name;
    key += `${step}${name};`;
  }
  // Standard time is the earlier clock, unless it only lasts a few weeks (Morocco during Ramadan).
  const lasting = [...steps].filter(([, count]) => count >= 180).map(([offset]) => offset);
  return { key, standard: Math.min(...(lasting.length ? lasting : steps.keys())) };
}

function utcLabel(minutes: number): string {
  const abs = Math.abs(minutes);
  return `UTC${minutes < 0 ? '−' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** "Europe/Paris" → "Paris", "America/Argentina/Buenos_Aires" → "Buenos Aires". */
const placeName = (timezone: string) => timezone.split('/').pop()!.replaceAll('_', ' ');

/** A timezone as the form shows it, like "(UTC+01:00) Paris". Its standard offset, without summer time. */
export function timezoneLabel(timezone: string, name = placeName(timezone), now = new Date()): string {
  return `(${utcLabel(clockOf(timezone, now).standard)}) ${name}`;
}

let timezoneList: TimezoneOption[] | undefined;
/**
 * The timezones the form offers: one place for each distinct clock, west to
 * east. Any place's timezone is still accepted, so campaigns saved with
 * another place keep it.
 */
export function timezoneOptions(): TimezoneOption[] {
  if (timezoneList) return timezoneList;
  const now = new Date();
  const groups = new Map<string, { standard: number; zones: string[] }>();
  for (const zone of Intl.supportedValuesOf('timeZone')) {
    const { key, standard } = clockOf(zone, now);
    const group = groups.get(key) ?? groups.set(key, { standard, zones: [] }).get(key)!;
    group.zones.push(zone);
  }
  const picked = new Map<string, TimezoneOption & { standard: number }>();
  for (const [id, name] of PLACES) {
    const { key, standard } = clockOf(id, now);
    if (!picked.has(key)) picked.set(key, { id, label: `(${utcLabel(standard)}) ${name ?? placeName(id)}`, standard });
  }
  // Clocks the list above doesn't cover, except research stations in Antarctica.
  for (const [key, { standard, zones }] of groups) {
    const id = zones.filter((z) => !/^(Antarctica|Arctic)\//.test(z)).sort()[0];
    if (id && !picked.has(key)) picked.set(key, { id, label: `(${utcLabel(standard)}) ${placeName(id)}`, standard });
  }
  timezoneList = [...picked.values()]
    .sort((a, b) => a.standard - b.standard || a.label.localeCompare(b.label))
    .map(({ id, label }) => ({ id, label }));
  return timezoneList;
}

function offsetMs(date: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** A Date as "YYYY-MM-DDTHH:MM" on the wall clock in `timezone`. */
export function toLocalInput(date: Date, timezone: string): string {
  return new Date(date.getTime() + offsetMs(date, timezone)).toISOString().slice(0, 16);
}

/** "YYYY-MM-DDTHH:MM" on the wall clock in `timezone` → a Date, or null if it isn't one. */
export function fromLocalInput(value: string, timezone: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const check = new Date(wall);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59) return null;
  // Guess with the offset at that moment, then correct once for a DST change in between.
  const guess = wall - offsetMs(new Date(wall), timezone);
  return new Date(wall - offsetMs(new Date(guess), timezone));
}
