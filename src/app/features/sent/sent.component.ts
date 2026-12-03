import { Component, HostListener, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, NavigationEnd, Router, RouterModule } from '@angular/router';
import { Subscription, combineLatest, filter, firstValueFrom, take } from 'rxjs';

import { OutreachAuthService } from '../../services/outreach-auth.service';
import { OutreachApiService } from '../../services/outreach-api.service';
import { BrowseNoticeComponent } from '../../shared/write-access/browse-notice.component';
import { WriteActionDirective } from '../../shared/write-access/write-action.directive';
import { PreloaderComponent } from '../../shared/preloader/preloader.component';
import { MailToast, MailToastComponent } from '../../shared/mail/mail-toast.component';
import { ContactLinkComponent } from '../../shared/contact-link/contact-link.component';
import { SentLetterComponent } from './sent-letter.component';
import { SENT_BY_LABELS, SentBy, SentGroup, SentRow, SentService } from './sent.service';

type FollowUpState = 'drafting' | 'ready';

interface GroupView {
  id: SentGroup;
  title: string;
  hint: string;
  rows: SentRow[];
  /** The rows drawn so far: the first PAGE, then PAGE more per "Show more". */
  visible: SentRow[];
  /** "Show 50 more" wording, or "" when every row is drawn. */
  more: string;
}

/**
 * Rows drawn per group at first (2026-11-23): the main workspace sends ~4,000
 * emails a month, and drawing every row froze the page on a phone.
 */
const PAGE = 50;

const GROUPS: Array<{ id: SentGroup; title: string; hint: string; }> = [
  { id: 'replies', title: 'Your replies', hint: 'Answers you sent from Inbox' },
  { id: 'engaged', title: 'Engaged', hint: "clicked a link. Follow up while it's fresh." },
  { id: 'opened', title: 'Opened', hint: 'The Marketing Assistant has a follow-up planned for each' },
  { id: 'none', title: 'No response yet', hint: 'The Marketing Assistant will try a new angle' },
];

/**
 * Sent (design_handoff_outreach_mail 1j): what went out in the last 30 days,
 * people who clicked at the top so they get a follow-up while it's fresh.
 * Replaces the Signal Engine's Sent tab (stat tiles, TODD snapshot and the
 * Sent-by chips are gone; "Sent by" is one select).
 */
@Component( {
  selector: 'app-sent',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, BrowseNoticeComponent, WriteActionDirective, PreloaderComponent, MailToastComponent, ContactLinkComponent, SentLetterComponent],
  templateUrl: './sent.component.html',
  styleUrl: './sent.component.css',
} )
export class SentComponent implements OnInit, OnDestroy {
  private readonly auth = inject( OutreachAuthService );
  private readonly sent = inject( SentService );
  private readonly api = inject( OutreachApiService );
  private readonly router = inject( Router );
  private readonly route = inject( ActivatedRoute );
  private subscription?: Subscription;
  private routeSubscription?: Subscription;

  private tenantId = '';
  private userId = '';
  private userEmail = '';

  loading = true;
  error = '';
  rows: SentRow[] = [];
  groups: GroupView[] = [];
  subtitle = '';
  byOptions: Array<{ id: SentBy | 'all'; label: string; }> = [{ id: 'all', label: 'Anyone' }];
  by: SentBy | 'all' = 'all';
  /** "No response yet" starts collapsed. */
  collapsed = new Set<SentGroup>( ['none'] );
  /** How many rows each group draws (PAGE until "Show more"). */
  private shown = new Map<SentGroup, number>();
  followUps = new Map<string, FollowUpState>();
  toast: MailToast | null = null;
  /** /sent/:id - the email being read (Ty, 2026-11-29); the list stays mounted under it. */
  openId = '';
  openRow: SentRow | null = null;
  openFollowUp: FollowUpState | null = null;

  ngOnInit (): void {
    this.syncOpen();
    this.routeSubscription = this.router.events.pipe( filter( ( event ) => event instanceof NavigationEnd ) ).subscribe( () => this.syncOpen() );
    // Browsing signed out: nothing to load, so don't sit on the loader.
    this.auth.isLoggedIn().pipe( take( 1 ) ).subscribe( ( signedIn ) => {
      if ( !signedIn ) this.loading = false;
    } );
    this.subscription = combineLatest( [this.auth.getTenantId(), this.auth.getUser()] ).subscribe( ( [tenantId, user] ) => {
      const next = String( tenantId || '' );
      this.userId = String( user?.uid || '' );
      this.userEmail = String( user?.email || '' );
      if ( !next || next === this.tenantId ) return;
      this.tenantId = next;
      void this.load();
    } );
  }

  ngOnDestroy (): void {
    this.subscription?.unsubscribe();
    this.routeSubscription?.unsubscribe();
  }

  @HostListener( 'document:keydown.escape' )
  onEscape (): void {
    if ( this.openId ) this.close();
  }

  open ( row: SentRow ): void {
    void this.router.navigate( ['/sent', row.id] );
  }

  close (): void {
    void this.router.navigate( ['/sent'] );
  }

  private syncOpen (): void {
    const id = this.route.snapshot.firstChild?.paramMap.get( 'id' ) || '';
    if ( id !== this.openId && typeof window !== 'undefined' ) window.scrollTo( { top: 0 } );
    this.openId = id;
    this.refreshOpen();
  }

  private refreshOpen (): void {
    this.openRow = this.openId ? this.rows.find( ( row ) => row.id === this.openId ) || null : null;
    // By the email id too, so a click made before the list loaded shows "drafting" at once.
    this.openFollowUp = ( this.openId && this.followUps.get( this.openId ) ) || ( this.openRow ? this.followUpState( this.openRow ) : null );
  }

  private get opts () {
    return { tenantId: this.tenantId, userId: this.userId || undefined, userEmail: this.userEmail || undefined };
  }

  async load (): Promise<void> {
    this.loading = true;
    this.error = '';
    try {
      this.rows = await this.sent.load( this.opts );
      const present = new Set( this.rows.map( ( row ) => row.by ) );
      // The design's three first, then anything else that actually sent.
      const order: SentBy[] = ['catalyst', 'manual', 'inbox_reply', 'reviewed_reply', 'maya', 'campaign', 'hot_lead'];
      this.byOptions = [{ id: 'all', label: 'Anyone' }, ...order.filter( ( id ) => present.has( id ) || ['catalyst', 'manual', 'reviewed_reply'].includes( id ) ).map( ( id ) => ( { id, label: SENT_BY_LABELS[id] } ) )];
      // A draft already waiting reads as ready, unless one is being drafted right now.
      for ( const row of this.rows ) if ( row.hasDraft && row.contactId && this.followUps.get( row.id ) !== 'drafting' ) this.followUps.set( row.contactId, 'ready' );
      this.rebuild();
      this.refreshOpen();
    } catch ( error: any ) {
      this.error = String( error?.error?.message || error?.message || 'Unable to load sent emails.' );
    } finally {
      this.loading = false;
    }
  }

  setBy ( value: SentBy | 'all' ): void {
    this.by = value;
    this.rebuild();
  }

  private rebuild (): void {
    const rows = this.by === 'all' ? this.rows : this.rows.filter( ( row ) => row.by === this.by );
    // Newest first inside each group (Ty, 2026-11-12: clicks-first hid what he just sent).
    const sorted = [...rows].sort( ( a, b ) => ( b.sentAt?.getTime() || 0 ) - ( a.sentAt?.getTime() || 0 ) );
    this.groups = GROUPS
      .map( ( group ) => this.view( { ...group, rows: sorted.filter( ( row ) => row.group === group.id ), visible: [], more: '' } ) )
      .filter( ( group ) => group.rows.length );
    const engaged = rows.filter( ( row ) => row.group === 'engaged' || row.group === 'opened' ).length;
    this.subtitle = `${ rows.length } sent in the last 30 days. ${ engaged } opened or clicked.${ rows.some( ( row ) => row.clicks ) ? ' The people who clicked are at the top.' : '' }`;
  }

  private view ( group: GroupView ): GroupView {
    const count = Math.min( group.rows.length, this.shown.get( group.id ) || PAGE );
    group.visible = group.rows.slice( 0, count );
    const left = group.rows.length - count;
    group.more = left > 0 ? `Show ${ Math.min( left, PAGE ) } more of ${ left }` : '';
    return group;
  }

  showMore ( group: GroupView ): void {
    this.shown.set( group.id, group.visible.length + PAGE );
    this.view( group );
  }

  toggle ( group: SentGroup ): void {
    if ( this.collapsed.has( group ) ) this.collapsed.delete( group );
    else this.collapsed.add( group );
  }

  followUpState ( row: SentRow ): FollowUpState | null {
    // The email's own key too: a person added to Network on the letter page has a contact id the list row
    // doesn't (Ty, 2026-12-01: Maggie Gray's follow-up was drafting for 27 s with no spinner, then no "ready").
    return this.followUps.get( row.id ) || ( row.contactId ? this.followUps.get( row.contactId ) : undefined ) || null;
  }

  async draftFollowUp ( row: SentRow ): Promise<void> {
    // Keyed by the email (the letter page and the list share it), so the button shows drafting and ready.
    const key = row.id;
    if ( !this.tenantId || !key || this.followUps.has( key ) ) return;
    this.followUps.set( key, 'drafting' );
    this.refreshOpen();
    try {
      const draft = await this.sent.draftFollowUp( row.contactId || '', this.opts, row.id );
      this.followUps.set( key, 'ready' );
      this.refreshOpen();
      // Straight into the editor (Ty, 2026-12-02), with the contact's angle shown there; Drafts keeps a copy.
      if ( await this.openInEditor( row, draft ) ) return;
      this.toast = { text: `The Marketing Assistant drafted a follow-up to ${ row.name }.`, action: { label: 'Review in Drafts', link: '/drafts' } };
    } catch ( error: any ) {
      this.followUps.delete( key );
      this.refreshOpen();
      // No thread to draft from (an email sent outside Outreach's flows): write it yourself.
      if ( error?.status === 404 && row.contactId ) {
        void this.router.navigate( ['/compose-email'], { queryParams: { id: row.contactId } } );
        return;
      }
      this.toast = { text: String( error?.error?.message || `The Marketing Assistant couldn't draft a follow-up to ${ row.name }.` ) };
    }
  }

  /** Opens a drafted follow-up in the composer, as Drafts' Edit does. False when it can't. */
  private async openInEditor ( row: SentRow, draft: { contactId: string; draftSubject: string; draftBody: string; } ): Promise<boolean> {
    if ( !draft.contactId || !draft.draftBody ) return false;
    try {
      const response = await firstValueFrom( this.api.createMomentumComposerHandoff( draft.contactId, {
        draftSubject: draft.draftSubject,
        draftBody: draft.draftBody,
        companyName: row.company,
        returnRoute: '/drafts',
        returnThreadId: draft.contactId,
        draftKind: 'outbound',
      }, this.opts ) );
      const reviewRoute = String( ( response as any )?.data?.reviewRoute || '' );
      if ( !reviewRoute ) return false;
      const url = new URL( reviewRoute, window.location.origin );
      await this.router.navigateByUrl( `${ url.pathname }${ url.search }` );
      return true;
    } catch {
      return false;
    }
  }

  trackByRow ( _index: number, row: SentRow ): string {
    return row.id;
  }

  trackByGroup ( _index: number, group: GroupView ): string {
    return group.id;
  }
}
