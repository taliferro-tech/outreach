import { Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';

import { ContactLinkComponent } from '../../shared/contact-link/contact-link.component';
import { WriteActionDirective } from '../../shared/write-access/write-action.directive';
import { prepareLetterHtml } from '../inbox/letter-html';
import { SentLetter, SentRow, SentService } from './sent.service';

/**
 * One sent email, read like an Inbox letter (Ty, 2026-11-29): exactly what
 * went out, who it went to - name, company, email and phone are
 * click-throughs to Lead Vault, Find, compose and the dialer - and the
 * "draft a follow-up" button, which used to sit on every Sent row.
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
  private frameObserver?: ResizeObserver;

  ngOnChanges ( changes: SimpleChanges ): void {
    if ( changes['row'] || changes['emailId'] ) this.fill();
    if ( changes['emailId'] ) void this.load();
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

  private fill (): void {
    const contact = this.letter?.contact;
    this.name = contact?.name || this.row?.name || '';
    this.company = contact?.company || this.row?.company || '';
    this.email = contact?.email || this.letter?.to || this.row?.email || '';
    this.phone = contact?.phone || '';
    this.contactId = this.letter?.contactId || this.row?.contactId || '';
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

  follow (): void {
    if ( this.row ) this.draftFollowUp.emit( this.row );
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
