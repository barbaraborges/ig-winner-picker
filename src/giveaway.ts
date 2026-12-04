import { isPlaceTimezone, serverTimezone, uniqueCampaignId, type Campaign, type CampaignSettings } from './campaigns.ts';
import type { Config, InstagramLogin } from './config.ts';
import { decrypt, encrypt, randomToken } from './crypto.ts';
import { drawWinner, qualifyCommenters } from './draw.ts';
import { InstagramClient } from './instagram.ts';
import type { DrawRecord, Store } from './store.ts';

const TOKEN_KEY = 'instagram_token';
const TOKEN_EXPIRES_KEY = 'instagram_token_expires_at';

export interface TokenStatus {
  login: InstagramLogin;
  source: 'refreshed' | 'environment' | 'missing';
  expiresAt: Date | null;
}

export type EntryWindow = 'upcoming' | 'open' | 'closed';

export function entryWindow(campaign: Pick<Campaign, 'entriesOpenAt' | 'entriesCloseAt'>, now: Date): EntryWindow {
  if (now < campaign.entriesOpenAt) return 'upcoming';
  if (now < campaign.entriesCloseAt) return 'open';
  return 'closed';
}

/** Ties the store, the Instagram client and each campaign's rules together for the admin pages. */
export class Giveaway {
  readonly config: Config;
  readonly store: Store;
  readonly instagram: InstagramClient;

  constructor(config: Config, store: Store, fetchImpl?: typeof globalThis.fetch) {
    this.config = config;
    this.store = store;
    this.instagram = new InstagramClient({
      login: config.instagram.login,
      getToken: () => this.accessToken(),
      userId: config.instagram.userId,
      apiVersion: config.instagram.apiVersion,
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
  }

  createCampaign(settings: CampaignSettings, now: Date): Campaign {
    const campaign: Campaign = {
      ...settings,
      id: uniqueCampaignId(settings.name, (id) => this.store.getCampaign(id) !== null),
      createdAt: now,
    };
    this.store.saveCampaign(campaign);
    return campaign;
  }

  updateCampaign(campaign: Campaign, settings: CampaignSettings): Campaign {
    const updated: Campaign = { ...campaign, ...settings };
    this.store.saveCampaign(updated);
    return updated;
  }

  /** The timezone for dates outside a campaign: the newest campaign's, else the server's. */
  defaultTimezone(): string {
    return this.newestCampaign()?.timezone ?? serverTimezone();
  }

  /**
   * The place a new campaign starts with: the newest campaign's, else the
   * server's. Empty when neither is a place (servers usually run on UTC), so
   * the organiser picks one.
   */
  suggestedTimezone(): string {
    return [this.newestCampaign()?.timezone, serverTimezone()].find((tz) => tz && isPlaceTimezone(tz)) ?? '';
  }

  private newestCampaign(): Campaign | undefined {
    return this.store.listCampaigns().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  }

  /** A token refreshed from the admin page wins over the one in the environment. */
  accessToken(): string | undefined {
    const stored = this.store.getSetting(TOKEN_KEY);
    if (stored) {
      try {
        return decrypt(this.config.encryptionKey, stored);
      } catch {
        // Encryption key changed: fall back to the environment token.
      }
    }
    return this.config.instagram.accessToken;
  }

  tokenStatus(): TokenStatus {
    const login = this.config.instagram.login;
    const expires = this.store.getSetting(TOKEN_EXPIRES_KEY);
    if (this.store.getSetting(TOKEN_KEY) && this.accessToken() !== this.config.instagram.accessToken) {
      return { login, source: 'refreshed', expiresAt: expires ? new Date(expires) : null };
    }
    return { login, source: this.config.instagram.accessToken ? 'environment' : 'missing', expiresAt: null };
  }

  async refreshToken(): Promise<Date> {
    const { accessToken, expiresAt } = await this.instagram.refreshToken();
    this.store.setSetting(TOKEN_KEY, encrypt(this.config.encryptionKey, accessToken));
    this.store.setSetting(TOKEN_EXPIRES_KEY, expiresAt.toISOString());
    return expiresAt;
  }

  /** Fetches the post's comments and applies the campaign's rules, without drawing. For checking before the live. */
  async checkPost(campaign: Campaign, postUrl: string) {
    const account = await this.instagram.getAccount();
    const media = await this.instagram.findMediaByUrl(postUrl, account);
    const comments = await this.instagram.listComments(media.id, campaign.includeReplies);
    const qualified = qualifyCommenters(comments, rules(campaign, account.username));
    const registered = this.store.registeredHandles(campaign.id);
    return {
      account,
      media,
      stats: qualified.stats,
      registeredQualifying: qualified.handles.filter((h) => registered.has(h)).length,
    };
  }

  /** Draws from the post's comments and records the result. Draws before entries close are practice runs. */
  async draw(campaign: Campaign, postUrl: string, now: Date): Promise<DrawRecord> {
    const account = await this.instagram.getAccount();
    const media = await this.instagram.findMediaByUrl(postUrl, account);
    const comments = await this.instagram.listComments(media.id, campaign.includeReplies);
    const qualified = qualifyCommenters(comments, rules(campaign, account.username));
    const practice = entryWindow(campaign, now) !== 'closed';
    const result = drawWinner(
      qualified.handles,
      this.store.registeredHandles(campaign.id),
      practice ? new Set() : this.store.previousWinners(campaign.id),
    );

    const record: DrawRecord = {
      id: randomToken(12),
      campaignId: campaign.id,
      createdAt: now.toISOString(),
      postUrl: media.permalink || postUrl,
      mediaId: media.id,
      practice,
      winnerHandle: result.winner,
      roll: result.roll,
      stats: {
        ...qualified.stats,
        alreadyDrawn: result.alreadyDrawn,
        skippedUnregistered: result.skippedUnregistered,
      },
    };
    this.store.saveDraw(record);
    return record;
  }

  /**
   * The winner's password, or null when the campaign has no passwords (or the entry is gone).
   * Throws if the password was sealed with another ENCRYPTION_KEY.
   */
  winnerPassword(campaign: Campaign, handle: string): string | null {
    if (!campaign.entryPasswords) return null;
    const passwordEnc = this.store.getEntry(campaign.id, handle)?.passwordEnc;
    return passwordEnc ? decrypt(this.config.encryptionKey, passwordEnc) : null;
  }

  /** Deletes every campaign whose deletion date has passed. Returns the names of those deleted. */
  deleteDueCampaigns(now: Date): string[] {
    const due = this.store.listCampaigns().filter((c) => now >= c.deleteDataAt);
    for (const c of due) this.store.deleteCampaign(c.id);
    return due.map((c) => c.name);
  }
}

function rules(campaign: Campaign, organiserHandle: string) {
  return {
    minMentions: campaign.minMentions,
    excludedHandles: new Set(campaign.excludedHandles),
    organiserHandle,
  };
}
