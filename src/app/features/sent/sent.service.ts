import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

import { environment } from '../../../environments/environment';
import { Email } from '../../models/email.model';
import { MomentumThread } from '../../models/momentum-thread.model';
import { OutreachApiService } from '../../services/outreach-api.service';

export type SentGroup = 'replies' | 'engaged' | 'opened' | 'none';

/** Who sent it, as the "Sent by" select names it. */
export type SentBy = 'catalyst' | 'manual' | 'inbox_reply' | 'reviewed_reply' | 'maya' | 'campaign' | 'hot_lead';

export const SENT_BY_LABELS: Record<SentBy, string> = {
  catalyst: 'Catalyst',
  manual: 'You, from Composer',
  inbox_reply: 'You, from Inbox',
  reviewed_reply: 'Reviewed reply',
  maya: 'Marketing Assistant',
  campaign: 'A campaign',
  hot_lead: 'Hot-lead follow-up',
};

/** The meta line's "· Sent by …" wording. */
const SENT_BY_META: Record<SentBy, string> = {
  catalyst: 'Sent by Catalyst',
  manual: 'Sent by you from Composer',
  inbox_reply: 'Your reply from Inbox',
  reviewed_reply: 'Reviewed reply',
  maya: 'Sent by the Marketing Assistant',
  campaign: 'Sent by a campaign',
  hot_lead: 'Hot-lead follow-up',
};

export interface SentRow {
  id: string;
  contactId: string;
  email: string;
  name: string;
  company: string;
  subject: string;
  sentAt: Date | null;
  meta: string;
  by: SentBy;
  opens: number;
  clicks: number;
  group: SentGroup;
  activity: string;
  /** "Maya follows up Wed, Oct 28", when her next step is known. */
  next: string;
  /** Maya already has a draft waiting for this person. */
  hasDraft: boolean;
}

const RANGE_DAYS = 30;
/** Same rule as the follow-up engine (momentum.contact-cap.js): a mail scanner
 *  opens and clicks every link within five minutes of a send, seconds apart. */
const SCANNER_AFTER_SEND_MS = 5 * 60 * 1000;
const SCANNER_BURST_MS = 5 * 1000;

/**
 * Sent (design_handoff_outreach_mail 1j): the last 30 days of sent email,
 * with each person's company and Maya's next step from their momentum
 * thread. Sent-by follows the old Signal Engine Sent tab's rules
 * (email-sent.component.ts resolveSendPresentation).
 */
@Injectable( { providedIn: 'root' } )
export class SentService {
  private readonly http = inject( HttpClient );
  private readonly outreachApi = inject( OutreachApiService );

  async load ( opts: { tenantId: string; userId?: string; userEmail?: string; }, now = new Date() ): Promise<SentRow[]> {
    const since = now.getTime() - RANGE_DAYS * 86400000;
    const [emails, threads] = await Promise.all( [
      this.loadEmails( since ),
      firstValueFrom( this.outreachApi.getSignalEngineBootstrap( opts ) )
        .then( ( response ) => ( Array.isArray( response?.data?.threads ) ? response.data.threads : [] ) as MomentumThread[] )
        .catch( () => [] as MomentumThread[] ),
    ] );

    const byContact = new Map<string, MomentumThread>();
    const byEmail = new Map<string, MomentumThread>();
    for ( const thread of threads ) {
      if ( thread.contactId ) byContact.set( String( thread.contactId ), thread );
      const address = String( ( thread as any ).emailAddress || '' ).trim().toLowerCase();
      if ( address ) byEmail.set( address, thread );
    }

    // Built a chunk at a time, letting the browser breathe in between: all
    // ~5,000 rows in one go froze the page for 5 seconds on the daily check
    // (2026-11-30), so taps did nothing.
    const rows: SentRow[] = [];
    for ( let start = 0; start < emails.length; start += ROWS_PER_CHUNK ) {
      if ( start ) await yieldToBrowser();
      for ( const email of emails.slice( start, start + ROWS_PER_CHUNK ) ) {
        if ( email.isTestSend ) continue;
        const address = String( email.to || '' ).trim().toLowerCase();
        const thread = ( email.contactId && byContact.get( String( email.contactId ) ) ) || byEmail.get( address ) || null;
        const row = toRow( email, thread, now );
        if ( !row.sentAt || row.sentAt.getTime() >= since ) rows.push( row );
      }
    }
    return rows;
  }

  /** Asks the Marketing Assistant for a follow-up to this sent email; it lands in Drafts as "Re: <subject>",
   *  following the relationship tip (momentum.assist-draft.js + momentum.followup-source.js). Works without a
   *  thread or a contact (campaign and Catalyst emails have neither). */
  /** Drafts the follow-up; returns the draft (its thread: contactId, draftSubject, draftBody) when the server sends it. */
  async draftFollowUp ( contactId: string, opts: { tenantId: string; userId?: string; userEmail?: string; }, sentEmailId = '' ): Promise<{ contactId: string; draftSubject: string; draftBody: string; }> {
    let headers = new HttpHeaders().set( 'x-tenant-id', opts.tenantId );
    if ( opts.userId ) headers = headers.set( 'x-user-id', opts.userId );
    if ( opts.userEmail ) headers = headers.set( 'x-user-email', opts.userEmail );
    const response = await firstValueFrom( this.http.post<{ data?: any; }>( `${ environment.backendURL }/outreach/momentum-threads/draft-assist`, { contactId, sentEmailId, purpose: 'follow_up' }, { headers } ) );
    const thread = response?.data?.thread || response?.data || {};
    return {
      contactId: String( thread.contactId || contactId || '' ),
      draftSubject: String( thread.draftSubject || '' ),
      draftBody: String( thread.draftBody || '' ),
    };
  }

  /** One sent email to read (GET /outreach/sent-emails/:id, Ty 2026-11-29). */
  async getEmail ( id: string ): Promise<SentLetter> {
    const response = await firstValueFrom( this.http.get<{ data: SentLetter; }>( `${ environment.backendURL }/outreach/sent-emails/${ encodeURIComponent( id ) }` ) );
    return response.data;
  }

  /** "Before you follow up" for one sent email: company, Catalyst's relationship tip, next step (sentEmailTip.service.js). */
  async getTip ( id: string ): Promise<SentTip> {
    const response = await firstValueFrom( this.http.get<{ data: SentTip; }>( `${ environment.backendURL }/outreach/sent-emails/${ encodeURIComponent( id ) }/tip` ) );
    return response.data;
  }

  /** The whole range in one call (GET /outreach/sent-emails, Ty 2026-11-12): paging
   *  /outreach/emails ten times in a row took over a minute. */
  private async loadEmails ( since: number ): Promise<Email[]> {
    const days = Math.max( 1, Math.ceil( ( Date.now() - since ) / 86400000 ) );
    const response = await firstValueFrom( this.http.get<{ data?: { records?: Email[]; }; }>( `${ environment.backendURL }/outreach/sent-emails`, { params: { days: String( days ) } } ) );
    return response?.data?.records || [];
  }
}

/** A sent email as it went out, with who it went to (email.service.js getSentEmail). */
export interface SentLetter {
  id: string;
  contactId: string;
  to: string;
  from: string;
  fromName: string;
  subject: string;
  html: string;
  text: string;
  date: string | null;
  opened: boolean;
  clicks: number;
  contact: { firstName: string; lastName: string; name: string; email: string; company: string; phone: string; };
}

/** GET /outreach/sent-emails/:id/tip. `companyGuessed`: named from the email's domain. */
export interface SentTip {
  contactId: string;
  company: string;
  companyGuessed: boolean;
  tip: string;
  action: string;
  task: string;
}

export function sentDate ( email: Email ): Date | null {
  const raw = email?.date;
  if ( !raw ) return null;
  if ( raw instanceof Date ) return raw;
  if ( typeof raw.toDate === 'function' ) return raw.toDate();
  if ( raw.seconds ) return new Date( raw.seconds * 1000 );
  const parsed = new Date( raw );
  return Number.isNaN( parsed.getTime() ) ? null : parsed;
}

function countOf ( list: unknown, fallback: unknown ): number {
  return Array.isArray( list ) ? list.length : Number( fallback || 0 ) || 0;
}

function timeOf ( value: any ): number {
  if ( !value ) return 0;
  if ( typeof value.toDate === 'function' ) return value.toDate().getTime();
  if ( value.seconds ) return value.seconds * 1000;
  // The server's JSON spells a Firestore time {_seconds}; unread, every click looked undated and counted (Mellody's 6 scanner clicks, 12-01).
  if ( value._seconds ) return value._seconds * 1000;
  return Date.parse( String( value ) ) || 0;
}

/**
 * Clicks a person made (Ty, 2026-10-31): scanners "clicked" every link,
 * phone number included, seconds after the send, so 165 of 441 emails read
 * as clicked when about 5 were. A click with no time is counted as before.
 */
export function personClicks ( clicks: unknown, sentAt: Date | null ): number {
  if ( !Array.isArray( clicks ) ) return 0;
  const sent = sentAt?.getTime() || 0;
  const times = clicks.map( ( click: any ) => timeOf( click?.timestamp ) ).sort( ( a, b ) => a - b );
  return times.filter( ( at, i ) => !at || ( ( !sent || at - sent >= SCANNER_AFTER_SEND_MS ) && ( i === 0 || at - times[i - 1] >= SCANNER_BURST_MS ) ) ).length;
}

/** An open within five minutes of the send is the scanner, not the person. */
export function personOpened ( email: any, sentAt: Date | null ): boolean {
  if ( !email?.opened && !email?.openedAt ) return false;
  const at = timeOf( email.openedAt );
  const sent = sentAt?.getTime() || 0;
  return !at || !sent || at - sent >= SCANNER_AFTER_SEND_MS;
}

export function sentBy ( email: Email ): SentBy {
  const type = String( email?.messageType || '' ).toLowerCase();
  const authority = String( email?.sendAuthority || '' ).toLowerCase();
  const origin = String( email?.signalOrigin || '' ).toLowerCase();
  const source = String( email?.sourceSystem || '' ).toLowerCase();
  if ( type === 'mailbox_reply' ) return 'inbox_reply';
  if ( type === 'hot_lead_seizure_auto_send' || authority === 'exception_hot_lead' ) return 'hot_lead';
  if ( type === 'reply_review_send' || authority === 'manual_reviewed' ) return 'reviewed_reply';
  if ( type.startsWith( 'momentum_' ) || authority === 'momentum_auto' || type === 'maya_send' || authority === 'maya' || origin === 'maya' || source === 'maya' ) return 'maya';
  if ( type.startsWith( 'campaign_' ) || authority === 'campaign' || !!email?.campaignId ) return 'campaign';
  if ( type === 'catalyst_send' || authority === 'catalyst' || origin === 'catalyst' ) return 'catalyst';
  return 'manual';
}

function activityLabel ( opens: number, clicks: number ): string {
  if ( clicks && opens ) return `Opened, clicked ${ clicks }×`;
  if ( clicks ) return `Clicked ${ clicks }×`;
  if ( opens ) return opens > 1 ? `Opened ${ opens }×` : 'Opened';
  return 'No opens yet';
}

const ROWS_PER_CHUNK = 400;

function yieldToBrowser (): Promise<void> {
  return new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
}

// Made once: toLocaleTimeString() builds a new formatter on every call, three per row.
const TIME_FORMAT = new Intl.DateTimeFormat( 'en-US', { hour: 'numeric', minute: '2-digit' } );
const DAY_FORMAT = new Intl.DateTimeFormat( 'en-US', { month: 'short', day: 'numeric' } );
const NEXT_FORMAT = new Intl.DateTimeFormat( 'en-US', { weekday: 'short', month: 'short', day: 'numeric' } );

/** "Today, 1:41 PM" or "Oct 5, 8:32 AM". */
function whenLabel ( date: Date | null, now: Date ): string {
  if ( !date ) return '';
  const time = TIME_FORMAT.format( date );
  const day = date.toDateString();
  if ( day === now.toDateString() ) return `Today, ${ time }`;
  if ( day === new Date( now.getTime() - 86400000 ).toDateString() ) return `Yesterday, ${ time }`;
  return `${ DAY_FORMAT.format( date ) }, ${ time }`;
}

function nameFromAddress ( address: string ): string {
  return address.split( '@' )[0].split( /[._-]+/ ).filter( Boolean ).map( ( part ) => part[0].toUpperCase() + part.slice( 1 ) ).join( ' ' );
}

function toRow ( email: Email, thread: MomentumThread | null, now: Date ): SentRow {
  const address = String( email.to || '' ).trim();
  const raw = email as any;
  const date = sentDate( email );
  const opens = Array.isArray( raw.opens ?? raw.openEvents ) || raw.openCount != null
    ? countOf( raw.opens ?? raw.openEvents, raw.openCount )
    : personOpened( raw, date ) ? 1 : 0;
  const clicks = Array.isArray( raw.clicks ) ? personClicks( raw.clicks, date ) : countOf( null, raw.clickCount );
  const by = sentBy( email );
  const nextAt = thread?.nextActionAt ? new Date( thread.nextActionAt ) : null;
  const next = nextAt && !Number.isNaN( nextAt.getTime() ) && nextAt.getTime() > now.getTime()
    ? `The Marketing Assistant follows up ${ NEXT_FORMAT.format( nextAt ) }`
    : '';
  return {
    id: String( email.id || `${ address }-${ date?.getTime() || '' }` ),
    contactId: String( email.contactId || thread?.contactId || '' ),
    email: address,
    name: String( email.contactName || thread?.contactName || '' ).trim() || nameFromAddress( address ) || address,
    company: String( thread?.companyName || '' ).trim(),
    subject: String( email.subject || '' ).trim() || '(no subject)',
    sentAt: date,
    meta: [whenLabel( date, now ), SENT_BY_META[by]].filter( Boolean ).join( ' · ' ),
    by,
    opens,
    clicks,
    // Inbox replies carry no tracking, so opens can't be known either way.
    group: raw.untracked ? 'replies' : clicks ? 'engaged' : opens ? 'opened' : 'none',
    activity: raw.untracked ? 'Not tracked' : activityLabel( opens, clicks ),
    next,
    hasDraft: thread?.userLane === 'drafts',
  };
}
