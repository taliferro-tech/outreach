import { contactLink } from './contact-link.component';

describe( 'contactLink (click-throughs, 11-29)', () => {
  it( 'company researches it in Find', () => {
    expect( contactLink( 'company', 'Acme & Co' ) ).toEqual( { href: 'https://find.16ahead.com/?query=Acme%20%26%20Co', title: 'Research Acme & Co' } );
  } );
  it( 'email opens compose addressed to them, and ignores non-addresses', () => {
    expect( contactLink( 'email', 'jo@acme.com' ).href ).toBe( 'https://outreach.16ahead.com/compose-email?to=jo%40acme.com' );
    expect( contactLink( 'email', 'not an email' ).href ).toBe( '' );
  } );
  it( 'a person with a contact id opens the contact; without one, Lead Vault', () => {
    expect( contactLink( 'person', 'Jo Lee', 'Acme', 'c1' ) ).toEqual( { href: 'https://network.16ahead.com/contact/c1', title: "Open Jo Lee's contact" } );
    expect( contactLink( 'person', 'Jo Lee', 'Acme' ).href ).toBe( 'https://lead-vault.16ahead.com/?query=Jo%20Lee%20Acme' );
    expect( contactLink( 'person', 'jo@acme.com' ).href ).toBe( '' );
  } );
  it( 'phone dials it', () => {
    expect( contactLink( 'phone', '(425) 790-9986' ) ).toEqual( { href: 'tel:4257909986', title: 'Call (425) 790-9986' } );
    expect( contactLink( 'phone', '+1 425.790.9986' ).href ).toBe( 'tel:+14257909986' );
    expect( contactLink( 'phone', '12' ).href ).toBe( '' );
  } );
  it( 'nothing to show, nothing to link', () => {
    expect( contactLink( 'company', '  ' ) ).toEqual( { href: '', title: '' } );
  } );
} );
