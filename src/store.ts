import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Campaign } from './campaigns.ts';
import type { CampaignLook } from './presets.ts';

export interface DrawStats {
  totalComments: number;
  uniqueCommenters: number;
  excluded: number;
  notEnoughTags: number;
  qualifying: number;
  alreadyDrawn: number;
  skippedUnregistered: number;
}

export interface DrawRecord {
  id: string;
  campaignId: string;
  createdAt: string;
  postUrl: string;
  mediaId: string;
  practice: boolean;
  winnerHandle: string | null;
  roll: string[];
  stats: DrawStats;
}

export type AddEntryResult = 'created' | 'duplicate';

/** Bumped when the tables change shape. 2: several campaigns. 3: a timezone per campaign. */
const SCHEMA_VERSION = 3;

/**
 * Everything the tool keeps, in one SQLite file.
 *
 * `secure_delete` makes SQLite overwrite deleted content instead of only
 * marking it free, and deleting a campaign checkpoints and vacuums, so
 * deleted entries don't linger in the file or its journal.
 */
export class Store {
  readonly db: DatabaseSync;
  /** Set when opening an older database dropped its single-campaign data. */
  readonly droppedLegacyData: boolean = false;
  /** Set when campaigns from before version 3 still need a timezone (see fillMissingTimezones). */
  readonly campaignsWithoutTimezone: number = 0;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(join(path, '..'), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA secure_delete = ON;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
    `);

    const version = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (version < 2) {
      // Version 1 kept one campaign's entries and draws, configured in .env. Those
      // settings are gone, so the data can't be tied to a campaign: delete it.
      const legacy = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'entries'").get();
      if (legacy) {
        this.db.exec('DROP TABLE IF EXISTS entries; DROP TABLE IF EXISTS draws; DELETE FROM settings WHERE key = \'wiped_at\';');
        this.droppedLegacyData = true;
      }
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS campaigns (
        id                TEXT PRIMARY KEY,
        name              TEXT NOT NULL,
        created_at        TEXT NOT NULL,
        entries_open_at   TEXT NOT NULL,
        entries_close_at  TEXT NOT NULL,
        delete_data_at    TEXT NOT NULL,
        timezone          TEXT NOT NULL DEFAULT '',
        min_mentions      INTEGER NOT NULL,
        excluded_handles  TEXT NOT NULL,
        include_replies   INTEGER NOT NULL,
        entry_passwords   INTEGER NOT NULL,
        look              TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS entries (
        campaign_id  TEXT NOT NULL REFERENCES campaigns (id) ON DELETE CASCADE,
        handle       TEXT NOT NULL,
        password_enc TEXT,
        created_at   TEXT NOT NULL,
        PRIMARY KEY (campaign_id, handle)
      );

      CREATE TABLE IF NOT EXISTS nonces (
        nonce      TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS draws (
        id            TEXT PRIMARY KEY,
        campaign_id   TEXT NOT NULL REFERENCES campaigns (id) ON DELETE CASCADE,
        created_at    TEXT NOT NULL,
        post_url      TEXT NOT NULL,
        media_id      TEXT NOT NULL,
        practice      INTEGER NOT NULL,
        winner_handle TEXT,
        roll_json     TEXT NOT NULL,
        stats_json    TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS draws_by_campaign ON draws (campaign_id, created_at);

      -- Operational settings shared by every campaign (e.g. a refreshed Instagram token).
      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

    `);

    // Version 2 campaigns used the TIMEZONE setting; the column is added empty and filled at startup.
    const columns = this.db.prepare('PRAGMA table_info(campaigns)').all() as { name: string }[];
    if (!columns.some((c) => c.name === 'timezone')) {
      this.db.exec("ALTER TABLE campaigns ADD COLUMN timezone TEXT NOT NULL DEFAULT ''");
    }
    this.campaignsWithoutTimezone = (
      this.db.prepare("SELECT COUNT(*) AS n FROM campaigns WHERE timezone = ''").get() as { n: number }
    ).n;
    this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }

  /** Gives campaigns from before version 3 a timezone (the old TIMEZONE setting). Returns how many. */
  fillMissingTimezones(timezone: string): number {
    return Number(this.db.prepare("UPDATE campaigns SET timezone = ? WHERE timezone = ''").run(timezone).changes);
  }

  static open(dataDir: string): Store {
    return new Store(join(dataDir, 'giveaway.sqlite'));
  }

  // ── Campaigns ─────────────────────────────────────────────────────────────

  saveCampaign(c: Campaign): void {
    this.db
      .prepare(
        `INSERT INTO campaigns (id, name, created_at, entries_open_at, entries_close_at, delete_data_at, timezone,
                                min_mentions, excluded_handles, include_replies, entry_passwords, look)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           name = excluded.name, entries_open_at = excluded.entries_open_at,
           entries_close_at = excluded.entries_close_at, delete_data_at = excluded.delete_data_at,
           timezone = excluded.timezone,
           min_mentions = excluded.min_mentions, excluded_handles = excluded.excluded_handles,
           include_replies = excluded.include_replies, entry_passwords = excluded.entry_passwords,
           look = excluded.look`,
      )
      .run(
        c.id,
        c.name,
        c.createdAt.toISOString(),
        c.entriesOpenAt.toISOString(),
        c.entriesCloseAt.toISOString(),
        c.deleteDataAt.toISOString(),
        c.timezone,
        c.minMentions,
        JSON.stringify(c.excludedHandles),
        c.includeReplies ? 1 : 0,
        c.entryPasswords ? 1 : 0,
        c.look,
      );
  }

  getCampaign(id: string): Campaign | null {
    const row = this.db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id) as CampaignRow | undefined;
    return row ? toCampaign(row) : null;
  }

  /** Newest entry window first. */
  listCampaigns(): Campaign[] {
    const rows = this.db.prepare('SELECT * FROM campaigns ORDER BY entries_open_at DESC, created_at DESC').all() as unknown as CampaignRow[];
    return rows.map(toCampaign);
  }

  /** Deletes a campaign with every entry, password and draw it had. Used nonces and settings stay. */
  deleteCampaign(id: string): void {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM entries WHERE campaign_id = ?').run(id);
      this.db.prepare('DELETE FROM draws WHERE campaign_id = ?').run(id);
      this.db.prepare('DELETE FROM campaigns WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM;');
  }

  // ── Entries ───────────────────────────────────────────────────────────────

  addEntry(campaignId: string, handle: string, passwordEnc: string | null, now: Date): AddEntryResult {
    const result = this.db
      .prepare(
        'INSERT INTO entries (campaign_id, handle, password_enc, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (campaign_id, handle) DO NOTHING',
      )
      .run(campaignId, handle, passwordEnc, now.toISOString());
    return result.changes === 1 ? 'created' : 'duplicate';
  }

  countEntries(campaignId: string): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM entries WHERE campaign_id = ?').get(campaignId) as { n: number };
    return row.n;
  }

  /** null if there's no entry for the handle; passwordEnc is null if the entry came without a password. */
  getEntry(campaignId: string, handle: string): { passwordEnc: string | null } | null {
    const row = this.db.prepare('SELECT password_enc FROM entries WHERE campaign_id = ? AND handle = ?').get(campaignId, handle) as
      | { password_enc: string | null }
      | undefined;
    return row ? { passwordEnc: row.password_enc } : null;
  }

  registeredHandles(campaignId: string): Set<string> {
    const rows = this.db.prepare('SELECT handle FROM entries WHERE campaign_id = ?').all(campaignId) as { handle: string }[];
    return new Set(rows.map((r) => r.handle));
  }

  /** Records a nonce; false if it was already used (a replayed request). Shared by every campaign. */
  useNonce(nonce: string, expiresAtMs: number, nowMs: number): boolean {
    this.db.prepare('DELETE FROM nonces WHERE expires_at < ?').run(nowMs);
    const result = this.db
      .prepare('INSERT INTO nonces (nonce, expires_at) VALUES (?, ?) ON CONFLICT (nonce) DO NOTHING')
      .run(nonce, expiresAtMs);
    return result.changes === 1;
  }

  // ── Draws ─────────────────────────────────────────────────────────────────

  saveDraw(draw: DrawRecord): void {
    this.db
      .prepare(
        `INSERT INTO draws (id, campaign_id, created_at, post_url, media_id, practice, winner_handle, roll_json, stats_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        draw.id,
        draw.campaignId,
        draw.createdAt,
        draw.postUrl,
        draw.mediaId,
        draw.practice ? 1 : 0,
        draw.winnerHandle,
        JSON.stringify(draw.roll),
        JSON.stringify(draw.stats),
      );
  }

  getDraw(id: string): DrawRecord | null {
    const row = this.db.prepare('SELECT * FROM draws WHERE id = ?').get(id) as DrawRow | undefined;
    return row ? toDraw(row) : null;
  }

  listDraws(campaignId: string): DrawRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM draws WHERE campaign_id = ? ORDER BY created_at DESC')
      .all(campaignId) as unknown as DrawRow[];
    return rows.map(toDraw);
  }

  /** Winners of the campaign's real (non-practice) draws, so a redraw never picks the same person twice. */
  previousWinners(campaignId: string): Set<string> {
    const rows = this.db
      .prepare('SELECT winner_handle FROM draws WHERE campaign_id = ? AND practice = 0 AND winner_handle IS NOT NULL')
      .all(campaignId) as { winner_handle: string }[];
    return new Set(rows.map((r) => r.winner_handle));
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  close(): void {
    this.db.close();
  }
}

interface CampaignRow {
  id: string;
  name: string;
  created_at: string;
  entries_open_at: string;
  entries_close_at: string;
  delete_data_at: string;
  timezone: string;
  min_mentions: number;
  excluded_handles: string;
  include_replies: number;
  entry_passwords: number;
  look: string;
}

function toCampaign(row: CampaignRow): Campaign {
  return {
    id: row.id,
    name: row.name,
    createdAt: new Date(row.created_at),
    entriesOpenAt: new Date(row.entries_open_at),
    entriesCloseAt: new Date(row.entries_close_at),
    deleteDataAt: new Date(row.delete_data_at),
    timezone: row.timezone || 'UTC',
    minMentions: row.min_mentions,
    excludedHandles: JSON.parse(row.excluded_handles) as string[],
    includeReplies: row.include_replies === 1,
    entryPasswords: row.entry_passwords === 1,
    look: row.look as CampaignLook,
  };
}

interface DrawRow {
  id: string;
  campaign_id: string;
  created_at: string;
  post_url: string;
  media_id: string;
  practice: number;
  winner_handle: string | null;
  roll_json: string;
  stats_json: string;
}

function toDraw(row: DrawRow): DrawRecord {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    createdAt: row.created_at,
    postUrl: row.post_url,
    mediaId: row.media_id,
    practice: row.practice === 1,
    winnerHandle: row.winner_handle,
    roll: JSON.parse(row.roll_json) as string[],
    stats: JSON.parse(row.stats_json) as DrawStats,
  };
}
