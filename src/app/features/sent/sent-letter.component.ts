import { Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';

import { ContactLinkComponent } from '../../shared/contact-link/contact-link.component';
import { WriteActionDirective } from '../../shared/write-access/write-action.directive';
import { prepareLetterHtml } from '../inbox/letter-html';
import { OutreachAuthService } from '../../services/outreach-auth.service';
import { OutreachDataService } from '../../services/outreach-data.service';
import { SentLetter, SentRow, SentService, SentTip } from './sent.service';
import { firstValueFrom } from 'rxjs';

/**
 * One sent email, read like an Inbox letter (Ty, 2026-11-29): exactly what
 * went out, who it went to - name, company, email and phone are
 * click-throughs to Lead Vault, Find, compose and the dialer - and the
 * "draft a follow-up" button, which used to sit on every Sent row.
 *
 * "Before you follow up" (Ty, 2026-11-30): the company (named from the email
 * domain when the contact has none) clickable to Find, Catalyst's
 * relationship tip, a next step from the opens and clicks, the follow-up
 * button, and "Add to Network" when the person isn't a contact.
 */
@Component( {
  selector: 'app-sent-letter',
  standalone: true,
  imports: [CommonModule, RouterModule, ContactLinkComponent, WriteActionDirective],
  templateUrl: './sent-letter.component.html',
  styleUrl: './sent-letter.component.css',
} )
export class SentLetterComponent implements OnChanges, OnDestroy {
  private readonly sent = inject( SentService );
  private readonly sanitizer = inject( DomSanitizer );
  private readonly host = inject( ElementRef<HTMLElement> );
  private readonly auth = inject( OutreachAuthService );
  private readonly data = inject( OutreachDataService );

  @Input( { required: true } ) emailId = '';
  /** The list's row, shown while the letter loads. */
  @Input() row: SentRow | null = null;
  @Input() followUp: 'drafting' | 'ready' | null = null;
  @Output() back = new EventEmitter<void>();
  @Output() draftFollowUp = new EventEmitter<SentRow>();

  @ViewChild( 'mailFrame' ) mailFrame?: ElementRef<HTMLIFrameElement>;

  loading = true;
  error = '';
  letter: SentLetter | null = null;
  frameDoc: SafeHtml | null = null;
  designed = false;
  paragraphs: string[] = [];
  name = '';
  company = '';
  email = '';
  phone = '';
  contactId = '';
  subject = '';
  when = '';
  activity = '';
  /** "Before you follow up". */
  tipLoading = false;
  tip: SentTip | null = null;
  companyGuessed = false;
  nextStep = '';
  /** "A follow-up draft is waiting in Drafts." / "The Marketing Assistant follows up Wed, Dec 3." / "Nothing planned yet." */
  plan = '';
  firstName = '';
  addLabel = 'Add them to Network';
  adding = false;
  added = false;
  addError = '';
  private frameObserver?: ResizeObserver;

  ngOnChanges ( changes: SimpleChanges ): void {
    if ( changes['row'] || changes['emailId'] || changes['followUp'] ) this.fill();
    if ( changes['emailId'] ) {
      void this.load();
      void this.loadTip();
    }
  }

  ngOnDestroy (): void {
    this.frameObserver?.disconnect();
  }

  private async load (): Promise<void> {
    const id = this.emailId;
    this.loading = true;
    this.error = '';
    this.letter = null;
    this.frameDoc = null;
    try {
      const letter = await this.sent.getEmail( id );
      if ( id !== this.emailId ) return;
      this.letter = letter;
      const mail = letter.html ? prepareLetterHtml( letter.html, this.theme() ) : null;
      this.designed = !!mail?.designed;
      // Built from the letter after prepareLetterHtml scrubbed it, shown in a frame sandboxed without scripts.
      this.frameDoc = mail ? this.sanitizer.bypassSecurityTrustHtml( mail.own ) : null;
      this.paragraphs = mail ? [] : String( letter.text || '' ).split( /\n{2,}/ ).map( ( p ) => p.trim() ).filter( Boolean );
      this.fill();
    } catch ( error: any ) {
      if ( id !== this.emailId ) return;
      this.error = error?.status === 404 ? 'That email isn’t there anymore.' : 'That email didn’t load. Please try again.';
    } finally {
      if ( id === this.emailId ) this.loading = false;
    }
  }

  private async loadTip (): Promise<void> {
    const id = this.emailId;
    this.tipLoading = true;
    this.tip = null;
    this.added = false;
    this.addError = '';
    try {
      const tip = await this.sent.getTip( id );
      if ( id !== this.emailId ) return;
      this.tip = tip;
      this.fill();
    } catch {
      // The panel still shows the company and next step without a tip.
    } finally {
      if ( id === this.emailId ) this.tipLoading = false;
    }
  }

  private fill (): void {
    const contact = this.letter?.contact;
    this.name = contact?.name || this.row?.name || '';
    this.company = contact?.company || this.row?.company || this.tip?.company || '';
    this.companyGuessed = !contact?.company && !this.row?.company && !!this.tip?.companyGuessed;
    this.email = contact?.email || this.letter?.to || this.row?.email || '';
    this.phone = contact?.phone || '';
    this.contactId = this.letter?.contactId || this.row?.contactId || this.tip?.contactId || this.contactId || '';
    this.firstName = contact?.firstName || ( this.name.includes( '@' ) ? '' : this.name.split( ' ' )[0] ) || '';
    this.addLabel = `Add ${ this.firstName || 'them' } to Network`;
    this.nextStep = this.buildNextStep();
    this.plan = this.buildPlan();
    this.subject = this.letter?.subject || this.row?.subject || '';
    this.when = this.row?.meta || '';
    this.activity = this.row?.activity || '';
  }

  onFrameLoad (): void {
    const frame = this.mailFrame?.nativeElement;
    const doc = frame?.contentDocument;
    if ( !frame || !doc?.body ) return;
    let pending = 0;
    const fit = () => {
      cancelAnimationFrame( pending );
      pending = requestAnimationFrame( () => {
        const height = `${ Math.ceil( doc.body.getBoundingClientRect().height ) }px`;
        if ( frame.style.height !== height ) frame.style.height = height;
      } );
    };
    fit();
    doc.querySelectorAll( 'img' ).forEach( ( img ) => img.addEventListener( 'load', fit ) );
    this.frameObserver?.disconnect();
    if ( typeof ResizeObserver !== 'undefined' ) {
      this.frameObserver = new ResizeObserver( fit );
      this.frameObserver.observe( frame );
    }
    doc.addEventListener( 'keydown', ( event: KeyboardEvent ) => {
      if ( event.key === 'Escape' ) document.dispatchEvent( new KeyboardEvent( 'keydown', { key: 'Escape', bubbles: true } ) );
    } );
  }

  /**
   * Whether a follow-up is already on its way (Ty, 2026-12-02: "I don't think there is any indication").
   * From the list's row: a draft waiting, the Marketing Assistant's next date, or nothing.
   */
  private buildPlan (): string {
    if ( this.followUp === 'ready' || this.row?.hasDraft ) return 'A follow-up draft is waiting in Drafts.';
    if ( this.row?.next ) return `${ this.row.next }.`;
    return this.row ? 'Nothing planned yet.' : '';
  }

  /** From the opens and clicks we already have; no AI. */
  private buildNextStep (): string {
    // The row's count leaves out link scanners' clicks; the letter's is raw.
    const clicks = this.row?.clicks ?? this.letter?.clicks ?? 0;
    const opened = this.letter?.opened ?? this.row?.group === 'opened';
    if ( clicks > 0 ) return `Clicked ${ clicks === 1 ? 'once' : `${ clicks }×` }. Follow up within a day, while it's fresh.`;
    if ( opened ) return 'Opened, no click yet. A short follow-up in two or three days.';
    return 'No open yet. Try a different subject in about a week.';
  }

  /**
   * Works from the letter alone: opened from a link, the list (and its row) can still be loading
   * (Ty, 2026-12-01: clicks did nothing for the 6 s the list took, then "ready" appeared).
   */
  follow (): void {
    const base: SentRow = this.row || {
      id: this.emailId, contactId: '', email: this.email, name: this.name || this.email, company: this.company, subject: this.subject,
      sentAt: null, meta: '', by: 'manual', opens: 0, clicks: 0, group: 'none', activity: '', next: '', hasDraft: false,
    };
    this.draftFollowUp.emit( { ...base, id: base.id || this.emailId, contactId: this.contactId || base.contactId } );
  }

  /** Saves the person as a Network contact, company filled in. */
  async addToNetwork (): Promise<void> {
    if ( this.adding || this.contactId || !this.email ) return;
    this.adding = true;
    this.addError = '';
    try {
      const tenantId = await firstValueFrom( this.auth.getTenantId() );
      if ( !tenantId ) throw new Error( 'no tenant' );
      const parts = this.name && !this.name.includes( '@' ) ? this.name.trim().split( /\s+/ ) : [];
      const firstName = parts[0] || '';
      const lastName = parts.slice( 1 ).join( ' ' );
      const now = new Date().toISOString();
      this.contactId = await this.data.addContact( tenantId, {
        firstName,
        lastName,
        displayName: [firstName, lastName].filter( Boolean ).join( ' ' ) || this.email,
        email: this.email.toLowerCase(),
        emailAddresses: [{ emailAddress: this.email.toLowerCase(), emailAddressType: 'work' }],
        company: { name: this.company } as any,
        dateAdded: now,
        source: 'outreach_sent',
      } as any );
      this.added = true;
    } catch {
      this.addError = 'Couldn’t add them. Please try again.';
    } finally {
      this.adding = false;
    }
  }

  private theme () {
    const style = getComputedStyle( this.host.nativeElement );
    const value = ( name: string, fallback: string ) => style.getPropertyValue( name ).trim() || fallback;
    return {
      text: value( '--text', '#f2f2f2' ),
      muted: value( '--muted', '#9aa0a6' ),
      link: value( '--blue', '#6ea8ff' ),
      line: value( '--surface2', '#2a2d34' ),
      font: style.fontFamily || 'system-ui, sans-serif',
    };
  }
}
