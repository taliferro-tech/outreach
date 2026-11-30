// SYNCED FROM taliferro-ui/contact-links - edit it there, then run
// taliferro-ui/contact-links/sync.sh.
//
// Every company, email address, person's name and phone number shown in
// 16Ahead is a click-through (Ty, 2026-11-29). It looks exactly like the text
// around it; hovering says what a click does:
//   company -> Find, researching that company
//   email   -> Outreach compose, addressed to them
//   person  -> their contact in Network when the record has a contact id,
//              else Lead Vault, searching for that person
//   phone   -> dials it (tel:), on a phone or a computer
//
//   <tt-contact kind="company" [value]="row.company"></tt-contact>
//   <tt-contact kind="person" [value]="row.name" [contactId]="row.contactId" [company]="row.company"></tt-contact>
import { Component, Input, OnChanges, Optional, ViewEncapsulation } from '@angular/core';
import { Router } from '@angular/router';

export type ContactLinkKind = 'company' | 'email' | 'person' | 'phone';

const FIND = 'https://find.16ahead.com';
const OUTREACH = 'https://outreach.16ahead.com';
const LEAD_VAULT = 'https://lead-vault.16ahead.com';
const NETWORK = 'https://network.16ahead.com';

/** Where a click goes, and what the hover says. Empty href when there's nothing to link. */
export function contactLink ( kind: ContactLinkKind, value: string, company = '', contactId = '' ): { href: string; title: string } {
  const text = String( value || '' ).trim();
  if ( !text ) return { href: '', title: '' };
  if ( kind === 'company' ) return { href: `${FIND}/?query=${encodeURIComponent( text )}`, title: `Research ${text}` };
  if ( kind === 'email' ) {
    if ( !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test( text ) ) return { href: '', title: '' };
    return { href: `${OUTREACH}/compose-email?to=${encodeURIComponent( text )}`, title: `Write to ${text}` };
  }
  if ( kind === 'person' ) {
    if ( text.includes( '@' ) ) return { href: '', title: '' };
    const id = String( contactId || '' ).trim();
    if ( id ) return { href: `${NETWORK}/contact/${encodeURIComponent( id )}`, title: `Open ${text}'s contact` };
    const query = [text, String( company || '' ).trim()].filter( Boolean ).join( ' ' );
    return { href: `${LEAD_VAULT}/?query=${encodeURIComponent( query )}`, title: `Find ${text} in Lead Vault` };
  }
  const digits = text.replace( /[^\d+]/g, '' ).replace( /(?!^)\+/g, '' );
  if ( digits.replace( '+', '' ).length < 7 ) return { href: '', title: '' };
  return { href: `tel:${digits}`, title: `Call ${text}` };
}

@Component( {
  selector: 'tt-contact',
  standalone: true,
  encapsulation: ViewEncapsulation.None,
  template: `@if ( link.href ) {<a class="tt-contact" [href]="link.href" [title]="link.title" [attr.target]="target" [attr.rel]="target ? 'noopener' : null" (click)="open($event)">{{ shown }}</a>} @else { {{ shown }} }`,
  styles: [`.tt-contact, .tt-contact:hover, .tt-contact:visited { color: inherit; font: inherit; text-decoration: none; cursor: pointer; }`],
} )
export class ContactLinkComponent implements OnChanges {
  @Input() kind: ContactLinkKind = 'company';
  @Input() value: string | null | undefined = '';
  /** Narrows a person search (Lead Vault) to their company. */
  @Input() company: string | null | undefined = '';
  /** A person with a contact record opens it in Network instead of searching Lead Vault. */
  @Input() contactId: string | null | undefined = '';
  /** Text to show instead of the value (e.g. a formatted phone number). */
  @Input() label: string | null | undefined = '';

  constructor ( @Optional() private readonly router: Router | null ) {}

  shown = '';
  link = { href: '', title: '' };
  /** Another app opens in a new tab, so you keep your place; a call or this app stays here. */
  target: string | null = null;

  ngOnChanges (): void {
    this.shown = String( this.label || this.value || '' );
    this.link = contactLink( this.kind, String( this.value || '' ), String( this.company || '' ), String( this.contactId || '' ) );
    const href = this.link.href;
    this.target = !href || href.startsWith( 'tel:' ) || this.sameApp( href ) ? null : '_blank';
  }

  open ( event: MouseEvent ): void {
    event.stopPropagation();
    const href = this.link.href;
    if ( !this.router || !this.sameApp( href ) || event.metaKey || event.ctrlKey || event.shiftKey ) return;
    event.preventDefault();
    const url = new URL( href );
    void this.router.navigateByUrl( url.pathname + url.search );
  }

  private sameApp ( href: string ): boolean {
    try { return typeof location !== 'undefined' && new URL( href ).origin === location.origin; } catch { return false; }
  }
}
