import { ApiError } from '../app.js';
import type {
  AdminAnnouncement,
  AdminAnnouncementCreateInput,
  AdminAnnouncementLevel,
  AdminAnnouncementStore,
  AdminAnnouncementTransitionResult,
  AdminAnnouncementUpdateInput,
  AnnouncementNotifier,
} from './types.js';

/** Announcement field limits (SD §5.2). */
export const ANNOUNCEMENT_TITLE_MAX_LENGTH = 200;
export const ANNOUNCEMENT_BODY_MAX_LENGTH = 5000;

/** Create payload from a client (before validation). */
export interface AdminAnnouncementCreateRequest {
  readonly title: string;
  readonly body: string;
  readonly level: AdminAnnouncementLevel;
  readonly expires_at: string | null;
}

function parseTitle(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > ANNOUNCEMENT_TITLE_MAX_LENGTH) {
    throw new ApiError(400, 'invalid_request', 'title must be 1-200 characters.');
  }
  return value.trim();
}

function parseBody(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > ANNOUNCEMENT_BODY_MAX_LENGTH) {
    throw new ApiError(400, 'invalid_request', 'body must be 1-5000 characters.');
  }
  return value.trim();
}

function parseLevel(value: unknown): AdminAnnouncementLevel {
  if (value !== 'info' && value !== 'warning' && value !== 'maintenance') {
    throw new ApiError(400, 'invalid_request', 'level must be info, warning or maintenance.');
  }
  return value;
}

function parseExpiresAt(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new ApiError(400, 'invalid_request', 'expires_at must be an ISO 8601 date or null.');
  }
  return value;
}

/**
 * Announcements (System Design §5.2). Admins create, edit, publish,
 * unpublish and archive announcements; users see the published, unexpired,
 * unread ones in the vault notification bell and dismiss them to mark read.
 */
export class AdminAnnouncementService {
  constructor(
    private readonly store: AdminAnnouncementStore,
    private readonly now: () => Date = () => new Date(),
    private readonly notifier?: AnnouncementNotifier,
  ) {}

  listAnnouncements(query: { status: 'all' | 'draft' | 'published' | 'archived'; cursor: string | null; limit: number }) {
    return this.store.listAnnouncements(query);
  }

  getAnnouncement(id: string) {
    return this.store.getAnnouncement(id);
  }

  createAnnouncement(request: AdminAnnouncementCreateRequest, adminId: string) {
    const input: AdminAnnouncementCreateInput = {
      title: parseTitle(request.title),
      body: parseBody(request.body),
      level: parseLevel(request.level),
      expires_at: parseExpiresAt(request.expires_at),
    };
    return this.store.createAnnouncement(input, adminId, this.now());
  }

  /**
   * Partial update of a draft or published announcement. Only the fields
   * present in the request are changed; `expires_at: null` clears it.
   * Throws 400 when the announcement is archived (via the store outcome).
   */
  updateAnnouncement(id: string, body: Record<string, unknown>): Promise<AdminAnnouncementTransitionResult> {
    const input: AdminAnnouncementUpdateInput = {
      ...('title' in body ? { title: parseTitle(body['title']) } : {}),
      ...('body' in body ? { body: parseBody(body['body']) } : {}),
      ...('level' in body ? { level: parseLevel(body['level']) } : {}),
      ...('expires_at' in body ? { expires_at: parseExpiresAt(body['expires_at']) } : {}),
    };
    return this.store.updateAnnouncement(id, input, this.now());
  }

  async publishAnnouncement(id: string) {
    const result = await this.store.publishAnnouncement(id, this.now());
    if (result.outcome === 'success') await this.notifyRecipients(result.announcement);
    return result;
  }

  /**
   * Emails a published announcement to every user who opted into email
   * (notify_email) with the master switch and this level on. Best-effort:
   * the publish already succeeded, so a mail failure is logged and never
   * fails the request; each recipient is attempted independently.
   */
  private async notifyRecipients(announcement: AdminAnnouncement): Promise<void> {
    const notifier = this.notifier;
    if (notifier === undefined) return;
    let recipients: readonly string[];
    try {
      recipients = await this.store.listAnnouncementEmailRecipients(announcement.level);
    } catch (error) {
      console.error(JSON.stringify({ level: 'error', event: 'announcement_email_recipients_failed', error: error instanceof Error ? error.message : 'unknown error' }));
      return;
    }
    const results = await Promise.allSettled(
      recipients.map((email) => notifier.sendAnnouncement({ email, title: announcement.title, body: announcement.body, level: announcement.level })),
    );
    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        console.error(JSON.stringify({ level: 'error', event: 'announcement_email_failed', email: recipients[index], error: result.reason instanceof Error ? result.reason.message : 'unknown error' }));
      }
    });
  }

  unpublishAnnouncement(id: string) {
    return this.store.unpublishAnnouncement(id);
  }

  archiveAnnouncement(id: string) {
    return this.store.archiveAnnouncement(id);
  }

  /**
   * User-side: published, unexpired announcements for a user, filtered by
   * their notification preferences (master off means none; a level off
   * drops that level).
   */
  private async listUserAnnouncements(userId: string, read: boolean) {
    const preferences = await this.store.getNotificationPreferences(userId);
    if (!preferences.notify_announcements) return [];
    const announcements = read
      ? await this.store.listReadAnnouncements(userId, this.now())
      : await this.store.listUnreadAnnouncements(userId, this.now());
    return announcements.filter((announcement) => {
      if (announcement.level === 'info') return preferences.notify_info;
      if (announcement.level === 'warning') return preferences.notify_warning;
      return preferences.notify_maintenance;
    });
  }

  /** User-side: published, unexpired, unread announcements for a user. */
  listUnreadAnnouncements(userId: string) {
    return this.listUserAnnouncements(userId, false);
  }

  /** User-side: published, unexpired, already-read announcements for a user. */
  listReadAnnouncements(userId: string) {
    return this.listUserAnnouncements(userId, true);
  }

  /** User-side: mark an announcement read (idempotent). Null when not published. */
  markAnnouncementRead(announcementId: string, userId: string) {
    return this.store.markAnnouncementRead(announcementId, userId, this.now());
  }
}
