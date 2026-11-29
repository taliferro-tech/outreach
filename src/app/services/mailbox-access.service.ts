import { Injectable } from '@angular/core';
import { firstValueFrom, take } from 'rxjs';
import { LoggerService } from './logger.service';
import { OutreachNotificationService } from './outreach-notification.service';
import {
  InboxCategory,
  MailboxConfigSummary,
  MailboxMessageDetail,
  MailboxMessageListItem,
  MailboxProviderId,
  OutreachApiService,
} from './outreach-api.service';

export interface MailboxAccessContext {
  tenantId: string;
  userId: string;
  userEmail?: string;
  displayName?: string;
  companyName?: string;
  /** From the wizard's "which email do you send from?" (/inbox-access?email=...&provider=...). */
  preferredEmail?: string;
  preferredProvider?: MailboxProviderId;
}

export interface MailboxFormState {
  id?: string;
  displayName: string;
  emailAddress: string;
  provider: MailboxProviderId;
  secret: string;
  authUsername: string;
  showAdvanced: boolean;
  imap: {
    host: string;
    port: number;
    secure: boolean;
  };
  smtp: {
    host: string;
    port: number;
    secure: boolean;
  };
}

export type MailboxReplyMode = 'text' | 'rich';

export interface MailboxReplyDraftState {
  subject: string;
  textBody: string;
  htmlBody: string;
  replyMode: MailboxReplyMode;
}

@Injectable()
export class MailboxAccessService {
  readonly mailboxProviders: Array<{ id: MailboxProviderId; label: string; }> = [
    { id: 'gmail', label: 'Gmail/Google Workspace' },
    { id: 'outlook', label: 'Outlook/Microsoft 365' },
    { id: 'icloud', label: 'iCloud' },
    { id: 'yahoo', label: 'Yahoo' },
    { id: 'dreamhost', label: 'DreamHost' },
    { id: 'other_imap', label: 'Other IMAP' },
  ];

  mailboxForm = this.createMailboxForm();
  mailboxConfigs: MailboxConfigSummary[] = [];
  connectedMailbox: MailboxConfigSummary | null = null;
  mailboxMessages: MailboxMessageListItem[] = [];
  selectedMailboxMessage: MailboxMessageDetail | null = null;
  mailboxReplyDraft = this.createMailboxReplyDraft();
  mailboxConnectionStatus = '';
  mailboxSyncStatus = '';
  mailboxReplyStatus = '';
  loadingMailboxes = false;
  loadingMailboxMessages = false;
  loadingMailboxDetail = false;
  isTestingMailbox = false;
  isSavingMailbox = false;
  isSyncingMailbox = false;
  isReplyingMailbox = false;
  isDeletingMailboxMessage = false;
  /** How many recent messages to list. The day-by-day inbox asks for more. */
  messageLimit = 20;
  /** The old three-pane inbox opened the newest message as soon as the list loaded. */
  openFirstMessage = true;

  private context: MailboxAccessContext | null = null;
  private lastContextKey = '';

  constructor(
    private outreachApi: OutreachApiService,
    private notificationService: OutreachNotificationService,
    private logger: LoggerService
  ) {}

  initialize(context: MailboxAccessContext): void {
    const nextContextKey = `${context.tenantId}:${context.userId}:${context.userEmail || ''}`;
    const contextChanged = nextContextKey !== this.lastContextKey;

    this.context = { ...context };
    this.lastContextKey = nextContextKey;

    if (!this.connectedMailbox && !this.mailboxConfigs.length) {
      this.hydrateMailboxForm(null);
    }

    if (contextChanged) {
      this.loadMailboxConfigs();
    }
  }

  get mailboxNeedsAdvancedSettings(): boolean {
    return this.mailboxForm.showAdvanced || this.mailboxForm.provider === 'other_imap' || !!this.connectedMailbox?.advancedRequired;
  }

  get hasMailboxConnection(): boolean {
    return !!this.connectedMailbox;
  }

  onMailboxProviderChange(): void {
    const defaults = this.getMailboxProviderDefaults(this.mailboxForm.provider);
    this.mailboxForm.imap = { ...defaults.imap };
    this.mailboxForm.smtp = { ...defaults.smtp };
    if (this.mailboxForm.provider === 'other_imap') {
      this.mailboxForm.showAdvanced = true;
    }
  }

  startAddingMailbox(): void {
    this.connectedMailbox = null;
    this.selectedMailboxMessage = null;
    this.mailboxMessages = [];
    this.mailboxConnectionStatus = '';
    this.mailboxSyncStatus = '';
    this.hydrateMailboxForm(null);
  }

  connectGoogleMailbox(): void {
    if (!this.context?.tenantId || !this.context?.userId) return;
    this.mailboxConnectionStatus = 'Opening Google authorization...';
    this.outreachApi.startGoogleMailboxOAuth(this.getMailboxRequestOptions())
      .pipe(take(1))
      .subscribe({
        next: (response) => {
          if (response?.data?.url && typeof window !== 'undefined') {
            window.location.href = response.data.url;
          }
        },
        error: (error) => {
          this.mailboxConnectionStatus = error?.error?.message || 'Unable to start Google mailbox connection.';
          this.notificationService.show('Error', this.mailboxConnectionStatus, 'error');
        }
      });
  }

  selectMailbox(mailbox: MailboxConfigSummary): void {
    if (!mailbox?.id || mailbox.id === this.connectedMailbox?.id) return;
    this.connectedMailbox = mailbox;
    this.hydrateMailboxForm(mailbox);
    this.selectedMailboxMessage = null;
    this.mailboxReplyDraft = this.createMailboxReplyDraft();
    // Clear the old inbox's letters so the loader shows: they stayed on screen
    // under the new address for up to a minute (Ty, 2026-11-29).
    this.mailboxMessages = [];
    this.loadMailboxMessages(mailbox.id);
  }

  setPrimaryMailbox(mailbox: MailboxConfigSummary): void {
    if (!mailbox?.id || mailbox.isPrimary) return;
    this.outreachApi.setPrimaryMailbox(mailbox.id, this.getMailboxRequestOptions())
      .pipe(take(1))
      .subscribe({
        next: () => this.loadMailboxConfigs(),
        error: (error) => {
          this.mailboxConnectionStatus = error?.error?.message || 'Unable to update the primary mailbox.';
          this.notificationService.show('Error', this.mailboxConnectionStatus, 'error');
        }
      });
  }

  loadMailboxConfigs(): void {
    if (!this.context?.tenantId || !this.context?.userId) return;

    this.loadingMailboxes = true;
    this.outreachApi.listMailboxes(this.getMailboxRequestOptions())
      .pipe(take(1))
      .subscribe({
        next: (response) => {
          this.loadingMailboxes = false;
          this.mailboxConfigs = Array.isArray(response?.data) ? response.data : [];
          const selectedId = this.connectedMailbox?.id;
          this.connectedMailbox = this.mailboxConfigs.find((mailbox) => mailbox.id === selectedId)
            || this.selectPreferredMailbox(this.mailboxConfigs);
          this.hydrateMailboxForm(this.connectedMailbox);

          if (this.connectedMailbox?.id) {
            this.loadMailboxMessages(this.connectedMailbox.id);
          } else {
            this.mailboxMessages = [];
            this.selectedMailboxMessage = null;
            this.mailboxReplyDraft = this.createMailboxReplyDraft();
          }
        },
        error: (error) => {
          this.loadingMailboxes = false;
          this.logger.error('Unable to load mailbox configs:', error);
          this.mailboxConnectionStatus = 'Unable to load mailbox connection settings right now.';
        }
      });
  }

  testMailboxConnection(): void {
    if (!this.context?.tenantId || !this.context?.userId) return;

    this.isTestingMailbox = true;
    this.mailboxConnectionStatus = 'Testing mailbox connection...';
    this.outreachApi.testMailboxConnection(this.buildMailboxPayload(), this.getMailboxRequestOptions())
      .pipe(take(1))
      .subscribe({
        next: (response) => {
          this.isTestingMailbox = false;
          const checks = response?.data?.checks;
          this.mailboxConnectionStatus = response?.message || 'Mailbox connection verified.';
          if (response?.data?.mailbox) {
            this.mailboxForm.showAdvanced = response.data.mailbox.advancedRequired === true;
          }
          this.notificationService.show(
            'Success',
            checks?.smtpVerified && checks?.imapVerified ? 'Mailbox connection verified.' : (response?.message || 'Mailbox check completed.'),
            'success'
          );
        },
        error: (error) => {
          this.isTestingMailbox = false;
          this.mailboxForm.showAdvanced = true;
          this.mailboxConnectionStatus = error?.error?.message || 'Mailbox connection failed.';
          this.notificationService.show(
            'Error',
            this.mailboxConnectionStatus,
            'error'
          );
        }
      });
  }

  /**
   * Connect inbox's guided flow (design_handoff_outreach_onboarding 2):
   * test, say which checks passed, and save only when both did. Unlike
   * testMailboxConnection/saveMailboxConnection it reports instead of
   * toasting, so the page can show each check tick off.
   */
  async connectWithChecks(): Promise<{ ok: boolean; smtpVerified: boolean; imapVerified: boolean; message: string; }> {
    if (!this.context?.tenantId || !this.context?.userId) {
      return { ok: false, smtpVerified: false, imapVerified: false, message: 'Please sign in again.' };
    }
    this.isTestingMailbox = true;
    try {
      const test = await firstValueFrom(this.outreachApi.testMailboxConnection(this.buildMailboxPayload(), this.getMailboxRequestOptions()));
      const checks = test?.data?.checks || { smtpVerified: false, imapVerified: false };
      if (!checks.smtpVerified || !checks.imapVerified) {
        return { ok: false, smtpVerified: !!checks.smtpVerified, imapVerified: !!checks.imapVerified, message: test?.message || '' };
      }
      this.isSavingMailbox = true;
      await firstValueFrom(this.outreachApi.saveMailbox(this.buildMailboxPayload(), this.getMailboxRequestOptions()));
      this.mailboxForm.secret = '';
      this.loadMailboxConfigs();
      return { ok: true, smtpVerified: true, imapVerified: true, message: '' };
    } catch (error: any) {
      const checks = error?.error?.data?.checks || {};
      return { ok: false, smtpVerified: !!checks.smtpVerified, imapVerified: !!checks.imapVerified, message: error?.error?.message || error?.message || '' };
    } finally {
      this.isTestingMailbox = false;
      this.isSavingMailbox = false;
    }
  }

  saveMailboxConnection(): void {
    if (!this.context?.tenantId || !this.context?.userId) return;

    this.isSavingMailbox = true;
    this.mailboxConnectionStatus = 'Saving mailbox connection...';
    this.outreachApi.saveMailbox(this.buildMailboxPayload(), this.getMailboxRequestOptions())
      .pipe(take(1))
      .subscribe({
        next: (response) => {
          this.isSavingMailbox = false;
          this.mailboxConnectionStatus = response?.message || 'Mailbox saved.';
          this.notificationService.show(
            'Success',
            'Mailbox connection saved.',
            'success'
          );
          this.mailboxForm.secret = '';
          this.loadMailboxConfigs();
        },
        error: (error) => {
          this.isSavingMailbox = false;
          this.mailboxConnectionStatus = error?.error?.message || 'Unable to save mailbox connection.';
          this.notificationService.show(
            'Error',
            this.mailboxConnectionStatus,
            'error'
          );
        }
      });
  }

  syncMailboxNow(): void {
    if (!this.connectedMailbox?.id) return;

    this.isSyncingMailbox = true;
    this.mailboxSyncStatus = 'Syncing inbox...';
    this.outreachApi.syncMailbox(this.connectedMailbox.id, this.getMailboxRequestOptions())
      .pipe(take(1))
      .subscribe({
        next: (response) => {
          this.isSyncingMailbox = false;
          this.mailboxSyncStatus = response?.message || 'Mailbox sync complete.';
          this.notificationService.show(
            'Success',
            `Mailbox sync complete. ${response?.data?.syncedCount || 0} message${response?.data?.syncedCount === 1 ? '' : 's'} processed.`,
            'success'
          );
          this.loadMailboxConfigs();
        },
        error: (error) => {
          this.isSyncingMailbox = false;
          this.mailboxSyncStatus = error?.error?.message || 'Mailbox sync failed.';
          this.notificationService.show(
            'Error',
            this.mailboxSyncStatus,
            'error'
          );
        }
      });
  }

  loadMailboxMessages(mailboxId: string): void {
    if (!mailboxId || !this.context?.tenantId || !this.context?.userId) return;

    this.loadingMailboxMessages = true;
    this.outreachApi.listMailboxMessages(mailboxId, {
      ...this.getMailboxRequestOptions(),
      limit: this.messageLimit
    })
      .pipe(take(1))
      .subscribe({
        next: (response) => {
          // Switched to another inbox while this one loaded: its letters don't belong on screen.
          if (this.connectedMailbox?.id && this.connectedMailbox.id !== mailboxId) return;
          this.loadingMailboxMessages = false;
          this.mailboxMessages = Array.isArray(response?.data) ? response.data : [];
          if (this.mailboxMessages.length === 0) {
            this.selectedMailboxMessage = null;
          } else if (!this.selectedMailboxMessage && this.openFirstMessage) {
            this.openMailboxMessage(this.mailboxMessages[0]);
          }
        },
        error: (error) => {
          if (this.connectedMailbox?.id && this.connectedMailbox.id !== mailboxId) return;
          this.loadingMailboxMessages = false;
          this.logger.error('Unable to load mailbox messages:', error);
          this.mailboxSyncStatus = error?.error?.message || 'Unable to load recent inbox messages.';
        }
      });
  }

  openMailboxMessage(message: MailboxMessageListItem): void {
    if (!this.connectedMailbox?.id || !message?.id) return;

    this.loadingMailboxDetail = true;
    this.outreachApi.getMailboxMessage(this.connectedMailbox.id, message.id, this.getMailboxRequestOptions())
      .pipe(take(1))
      .subscribe({
        next: (response) => {
          this.loadingMailboxDetail = false;
          this.selectedMailboxMessage = response?.data || null;
          this.mailboxReplyDraft = this.createReplyDraftFromMessage( this.selectedMailboxMessage );
        },
        error: (error) => {
          this.loadingMailboxDetail = false;
          this.mailboxReplyStatus = error?.error?.message || 'Unable to open this message.';
        }
      });
  }

  /** Categories and, for the connected mailbox, which message has which. */
  async loadInboxCategories(): Promise<{ categories: InboxCategory[]; assignments: Record<string, string>; }> {
    const mailboxId = this.connectedMailbox?.id;
    if (!mailboxId) return { categories: [], assignments: {} };
    const response = await firstValueFrom(this.outreachApi.listInboxCategories(mailboxId, this.getMailboxRequestOptions()));
    return { categories: response?.data?.categories || [], assignments: response?.data?.assignments || {} };
  }

  async createInboxCategory(name: string): Promise<InboxCategory> {
    const response = await firstValueFrom(this.outreachApi.createInboxCategory(name, this.getMailboxRequestOptions()));
    return response.data;
  }

  async categorizeMessages(ids: string[], categoryId: string | null): Promise<void> {
    const mailboxId = this.connectedMailbox?.id;
    if (!mailboxId || !ids.length) return;
    await firstValueFrom(this.outreachApi.categorizeInboxMessages(mailboxId, ids, categoryId, this.getMailboxRequestOptions()));
  }

  /** One message's full text, without making it the selected message. */
  async fetchMessageDetail(messageId: string): Promise<MailboxMessageDetail | null> {
    const mailboxId = this.connectedMailbox?.id;
    if (!mailboxId || !messageId) return null;
    try {
      const response = await firstValueFrom(this.outreachApi.getMailboxMessage(mailboxId, messageId, this.getMailboxRequestOptions()));
      return response?.data || null;
    } catch (error) {
      this.logger.error('Unable to open mailbox message:', error);
      return null;
    }
  }

  /** One attachment's bytes (the letter's Open / Save); null when it can't be fetched. */
  async fetchAttachment(messageId: string, attachmentId: string): Promise<Blob | null> {
    const mailboxId = this.connectedMailbox?.id;
    if (!mailboxId || !messageId || !attachmentId) return null;
    try {
      return await firstValueFrom(this.outreachApi.getMailboxAttachment(mailboxId, messageId, attachmentId, this.getMailboxRequestOptions()));
    } catch (error) {
      this.logger.error('Unable to open attachment:', error);
      return null;
    }
  }

  /**
   * Replies to one message with a plain-text body (the inbox's Send and
   * quick Send). Marks it replied in the list; throws the server's message
   * when it fails.
   */
  async sendReplyTo(messageId: string, reply: { subject: string; text: string; }): Promise<void> {
    const mailboxId = this.connectedMailbox?.id;
    const text = String(reply.text || '').trim();
    if (!mailboxId || !messageId || !text) throw new Error('Nothing to send.');
    try {
      await firstValueFrom(this.outreachApi.replyToMailboxMessage(mailboxId, messageId, {
        subject: reply.subject,
        body: text,
        text,
        html: this.convertTextToReplyHtml(text),
      }, this.getMailboxRequestOptions()));
    } catch (error: any) {
      throw new Error(error?.error?.message || 'Unable to send reply.');
    }
    const listed = this.mailboxMessages.find(item => item.id === messageId);
    if (listed) listed.replied = true;
  }

  /**
   * TODD's reply for a contact's thread (the same draft-assist Needs you
   * uses). Plain text; throws when TODD can't write one.
   */
  async draftReplyWithTodd(contactId: string): Promise<string> {
    if (!contactId) throw new Error('16Ahead needs this sender in your contacts to write a reply.');
    let data: any = {};
    try {
      const response = await firstValueFrom(this.outreachApi.draftAssistMomentumReply(contactId, this.getMailboxRequestOptions()));
      data = response?.data || {};
    } catch (error: any) {
      throw new Error(error?.error?.message || "16Ahead couldn't write this one. Try writing your own.");
    }
    const body = String(data.replyDraftBody || data.draftBody || data.body || '');
    const text = this.convertReplyHtmlToText(body) || body.trim();
    if (!text) throw new Error("16Ahead couldn't write this one. Try writing your own.");
    return text;
  }

  /**
   * A reply written from the email itself (any sender, contact or not).
   * Plain text; throws when 16Ahead can't write one.
   */
  async draftReplyFromEmail(messageId: string): Promise<string> {
    const mailboxId = this.connectedMailbox?.id;
    if (!mailboxId || !messageId) throw new Error("16Ahead couldn't write this one. Try writing your own.");
    let body = '';
    try {
      const response = await firstValueFrom(this.outreachApi.draftMailboxReply(mailboxId, messageId, this.getMailboxRequestOptions()));
      body = String(response?.data?.body || '').trim();
    } catch (error: any) {
      throw new Error(error?.error?.message || "16Ahead couldn't write this one. Try writing your own.");
    }
    if (!body) throw new Error("16Ahead couldn't write this one. Try writing your own.");
    return body;
  }

  deleteSelectedMailboxMessage(): void {
    if (!this.connectedMailbox?.id || !this.selectedMailboxMessage?.id || this.isDeletingMailboxMessage) return;
    if (typeof window !== 'undefined' && !window.confirm('Delete this inbox message from the connected mailbox?')) return;

    const deletedMessageId = this.selectedMailboxMessage.id;
    this.isDeletingMailboxMessage = true;
    this.mailboxReplyStatus = 'Deleting message...';
    this.outreachApi.deleteMailboxMessage(
      this.connectedMailbox.id,
      deletedMessageId,
      this.getMailboxRequestOptions()
    )
      .pipe(take(1))
      .subscribe({
        next: () => {
          this.isDeletingMailboxMessage = false;
          this.mailboxReplyStatus = 'Message deleted.';
          this.notificationService.show(
            'Success',
            'Inbox message deleted.',
            'success'
          );

          this.mailboxMessages = this.mailboxMessages.filter((message) => message.id !== deletedMessageId);
          if (this.selectedMailboxMessage?.id === deletedMessageId) {
            this.selectedMailboxMessage = null;
            this.mailboxReplyDraft = this.createMailboxReplyDraft();
          }

          if (this.connectedMailbox?.id) {
            this.loadMailboxMessages(this.connectedMailbox.id);
          }
        },
        error: (error) => {
          this.isDeletingMailboxMessage = false;
          this.mailboxReplyStatus = error?.error?.message || 'Unable to delete this message.';
          this.notificationService.show(
            'Error',
            this.mailboxReplyStatus,
            'error'
          );
        }
      });
  }

  /**
   * Deletes several messages from the connected mailbox, one request each.
   * Returns how many went; the rest stay in the list.
   */
  async deleteMailboxMessages(messageIds: string[], options: { notify?: boolean } = {}): Promise<{ deleted: number; failed: number }> {
    const mailboxId = this.connectedMailbox?.id;
    if (!mailboxId || !messageIds.length || this.isDeletingMailboxMessage) return { deleted: 0, failed: 0 };

    this.isDeletingMailboxMessage = true;
    this.mailboxReplyStatus = `Deleting ${messageIds.length} message${messageIds.length === 1 ? '' : 's'}...`;
    const deletedIds = new Set<string>();
    for (const messageId of messageIds) {
      try {
        await firstValueFrom(this.outreachApi.deleteMailboxMessage(mailboxId, messageId, this.getMailboxRequestOptions()));
        deletedIds.add(messageId);
      } catch (error) {
        this.logger.error('Unable to delete mailbox message:', error);
      }
    }

    this.isDeletingMailboxMessage = false;
    this.mailboxMessages = this.mailboxMessages.filter((message) => !deletedIds.has(message.id));
    if (this.selectedMailboxMessage && deletedIds.has(this.selectedMailboxMessage.id)) {
      this.selectedMailboxMessage = null;
      this.mailboxReplyDraft = this.createMailboxReplyDraft();
    }
    const failed = messageIds.length - deletedIds.size;
    this.mailboxReplyStatus = failed
      ? `Deleted ${deletedIds.size}. ${failed} couldn't be deleted.`
      : `Deleted ${deletedIds.size} message${deletedIds.size === 1 ? '' : 's'}.`;
    // The inbox says it itself, with Undo; other callers get the notification.
    if (options.notify !== false) this.notificationService.show(failed ? 'Error' : 'Success', this.mailboxReplyStatus, failed ? 'error' : 'success');
    return { deleted: deletedIds.size, failed };
  }

  sendMailboxReply(): void {
    if (!this.connectedMailbox?.id || !this.selectedMailboxMessage?.id || !this.canSendMailboxReply) return;

    const textBody = this.getReplyTextBody();
    const htmlBody = this.mailboxReplyDraft.replyMode === 'rich'
      ? this.normalizeRichReplyHtml(this.mailboxReplyDraft.htmlBody)
      : '';

    const repliedMessageId = this.selectedMailboxMessage.id;
    this.isReplyingMailbox = true;
    this.mailboxReplyStatus = 'Sending reply...';
    this.outreachApi.replyToMailboxMessage(
      this.connectedMailbox.id,
      this.selectedMailboxMessage.id,
      {
        subject: this.mailboxReplyDraft.subject,
        body: textBody,
        text: textBody,
        html: htmlBody || undefined,
      },
      this.getMailboxRequestOptions()
    )
      .pipe(take(1))
      .subscribe({
        next: () => {
          this.isReplyingMailbox = false;
          this.mailboxReplyStatus = 'Reply sent.';
          this.clearReplyBodies();
          // Show it as answered now; the reload below confirms it from the server.
          if (this.selectedMailboxMessage?.id === repliedMessageId) this.selectedMailboxMessage.replied = true;
          const listed = this.mailboxMessages.find(item => item.id === repliedMessageId);
          if (listed) listed.replied = true;
          this.notificationService.show(
            'Success',
            'Reply sent.',
            'success'
          );
          if (this.connectedMailbox?.id) {
            this.loadMailboxMessages(this.connectedMailbox.id);
          }
        },
        error: (error) => {
          this.isReplyingMailbox = false;
          this.mailboxReplyStatus = error?.error?.message || 'Unable to send reply.';
          this.notificationService.show(
            'Error',
            this.mailboxReplyStatus,
            'error'
          );
        }
      });
  }

  disconnectMailboxConnection(): void {
    if (!this.connectedMailbox?.id) return;

    this.outreachApi.disconnectMailbox(this.connectedMailbox.id, this.getMailboxRequestOptions())
      .pipe(take(1))
      .subscribe({
        next: () => {
          this.notificationService.show(
            'Success',
            'Mailbox disconnected.',
            'success'
          );
          this.mailboxConnectionStatus = 'Mailbox disconnected.';
          this.connectedMailbox = null;
          this.mailboxMessages = [];
          this.selectedMailboxMessage = null;
          this.mailboxReplyDraft = this.createMailboxReplyDraft();
          this.hydrateMailboxForm(null);
          this.loadMailboxConfigs();
        },
        error: (error) => {
          this.mailboxConnectionStatus = error?.error?.message || 'Unable to disconnect mailbox.';
          this.notificationService.show(
            'Error',
            this.mailboxConnectionStatus,
            'error'
          );
        }
      });
  }

  private createMailboxForm(): MailboxFormState {
    return {
      id: undefined,
      displayName: '',
      emailAddress: '',
      provider: 'gmail' as MailboxProviderId,
      secret: '',
      authUsername: '',
      showAdvanced: false,
      imap: {
        host: 'imap.gmail.com',
        port: 993,
        secure: true,
      },
      smtp: {
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
      },
    };
  }

  get canSendMailboxReply(): boolean {
    return !!this.getReplyTextBody();
  }

  setReplyMode(mode: MailboxReplyMode): void {
    if (this.mailboxReplyDraft.replyMode === mode) return;

    if (mode === 'rich' && !this.normalizeRichReplyHtml(this.mailboxReplyDraft.htmlBody) && this.mailboxReplyDraft.textBody.trim()) {
      this.mailboxReplyDraft.htmlBody = this.convertTextToReplyHtml(this.mailboxReplyDraft.textBody);
    }

    this.mailboxReplyDraft.replyMode = mode;
  }

  updateReplyHtml(html: string): void {
    this.mailboxReplyDraft.htmlBody = html || '';
  }

  updateReplyTextFromHtml(text: string): void {
    if (this.mailboxReplyDraft.replyMode !== 'rich') return;
    this.mailboxReplyDraft.textBody = String(text || '').trim();
  }

  private getMailboxProviderDefaults(provider: MailboxProviderId) {
    const presets: Record<string, { imap: { host: string; port: number; secure: boolean; }; smtp: { host: string; port: number; secure: boolean; }; }> = {
      gmail: {
        imap: { host: 'imap.gmail.com', port: 993, secure: true },
        smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
      },
      outlook: {
        imap: { host: 'outlook.office365.com', port: 993, secure: true },
        smtp: { host: 'smtp.office365.com', port: 587, secure: false },
      },
      icloud: {
        imap: { host: 'imap.mail.me.com', port: 993, secure: true },
        smtp: { host: 'smtp.mail.me.com', port: 587, secure: false },
      },
      yahoo: {
        imap: { host: 'imap.mail.yahoo.com', port: 993, secure: true },
        smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: true },
      },
      dreamhost: {
        imap: { host: 'imap.dreamhost.com', port: 993, secure: true },
        smtp: { host: 'smtp.dreamhost.com', port: 465, secure: true },
      },
      other_imap: {
        imap: { host: '', port: 993, secure: true },
        smtp: { host: '', port: 465, secure: true },
      },
    };

    return presets[provider] || presets['other_imap'];
  }

  private buildMailboxPayload() {
    return {
      ...(this.mailboxForm.id ? { id: this.mailboxForm.id } : {}),
      displayName: (this.mailboxForm.displayName || this.context?.companyName || this.context?.displayName || '').toString().trim(),
      emailAddress: (this.mailboxForm.emailAddress || '').toString().trim().toLowerCase(),
      provider: this.mailboxForm.provider,
      secret: (this.mailboxForm.secret || '').toString(),
      auth: {
        username: (this.mailboxForm.authUsername || this.mailboxForm.emailAddress || '').toString().trim().toLowerCase()
      },
      imap: {
        host: (this.mailboxForm.imap.host || '').toString().trim(),
        port: Number(this.mailboxForm.imap.port) || 993,
        secure: !!this.mailboxForm.imap.secure
      },
      smtp: {
        host: (this.mailboxForm.smtp.host || '').toString().trim(),
        port: Number(this.mailboxForm.smtp.port) || 465,
        secure: !!this.mailboxForm.smtp.secure
      }
    };
  }

  private createMailboxReplyDraft(subject = ''): MailboxReplyDraftState {
    return {
      subject,
      textBody: '',
      htmlBody: '',
      replyMode: 'text',
    };
  }

  private createReplyDraftFromMessage(message: MailboxMessageDetail | null): MailboxReplyDraftState {
    const fallbackSubject = message?.subject && /^re:/i.test(message.subject)
      ? message.subject
      : `Re: ${message?.subject || 'Quick note'}`;
    const suggestedBody = String(message?.replyDraftBody || '').trim();
    const suggestedSubject = String(message?.replyDraftSubject || '').trim() || fallbackSubject;

    if (!suggestedBody) {
      return this.createMailboxReplyDraft(fallbackSubject);
    }

    return {
      subject: suggestedSubject,
      textBody: suggestedBody,
      htmlBody: this.convertTextToReplyHtml(suggestedBody),
      replyMode: 'text',
    };
  }

  private clearReplyBodies(): void {
    this.mailboxReplyDraft.textBody = '';
    this.mailboxReplyDraft.htmlBody = '';
    this.mailboxReplyDraft.replyMode = 'text';
  }

  private getReplyTextBody(): string {
    if (this.mailboxReplyDraft.replyMode === 'rich') {
      const richText = String(this.mailboxReplyDraft.textBody || '').trim();
      if (richText) return richText;
      return this.convertReplyHtmlToText(this.mailboxReplyDraft.htmlBody);
    }

    return String(this.mailboxReplyDraft.textBody || '').trim();
  }

  private normalizeRichReplyHtml(html: string): string {
    return String(html || '').trim();
  }

  private convertTextToReplyHtml(text: string): string {
    const normalized = String(text || '').trim();
    if (!normalized) return '';

    return normalized
      .split(/\n{2,}/)
      .map((paragraph) => `<p>${this.escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
      .join('');
  }

  private convertReplyHtmlToText(html: string): string {
    return String(html || '')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<li>/gi, '- ')
      .replace(/<\/li>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&#39;/gi, '\'')
      .replace(/&quot;/gi, '"')
      .replace(/\r/g, '')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  private escapeHtml(text: string): string {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private getMailboxRequestOptions() {
    return {
      tenantId: this.context?.tenantId,
      userId: this.context?.userId,
      userEmail: this.context?.userEmail || undefined
    };
  }

  private hydrateMailboxForm(mailbox: MailboxConfigSummary | null): void {
    if (!mailbox) {
      this.mailboxForm = {
        ...this.createMailboxForm(),
        displayName: this.context?.companyName || this.context?.displayName || '',
        emailAddress: this.context?.preferredEmail || this.context?.userEmail || '',
        ...(this.context?.preferredProvider ? { provider: this.context.preferredProvider } : {}),
      };
      if (this.context?.preferredProvider) this.onMailboxProviderChange();
      return;
    }

    this.mailboxForm = {
      id: mailbox.id || undefined,
      displayName: mailbox.displayName || '',
      emailAddress: mailbox.emailAddress || '',
      provider: mailbox.provider || 'gmail',
      secret: '',
      authUsername: mailbox.auth?.username || mailbox.emailAddress || '',
      showAdvanced: mailbox.advancedRequired === true,
      imap: {
        host: mailbox.imap?.host || '',
        port: mailbox.imap?.port || 993,
        secure: mailbox.imap?.secure !== false,
      },
      smtp: {
        host: mailbox.smtp?.host || '',
        port: mailbox.smtp?.port || 465,
        secure: mailbox.smtp?.secure !== false,
      },
    };
  }

  private selectPreferredMailbox(mailboxes: MailboxConfigSummary[]): MailboxConfigSummary | null {
    if (!Array.isArray(mailboxes) || mailboxes.length === 0) return null;
    return mailboxes.find((mailbox) => mailbox?.isPrimary || mailbox?.id === 'primary') || mailboxes[0] || null;
  }
}
