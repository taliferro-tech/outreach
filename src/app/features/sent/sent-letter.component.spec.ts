import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { SentLetterComponent } from './sent-letter.component';
import { SentService } from './sent.service';
import { OutreachAuthService } from '../../services/outreach-auth.service';
import { OutreachDataService } from '../../services/outreach-data.service';
import { WriteAccessService } from '../../services/write-access.service';

describe( 'Sent letter: before you follow up (Ty, 2026-11-30)', () => {
  const letter = { id: 'e1', contactId: '', to: 'lucy@inspiredcapital.com', from: '', fromName: '', subject: 'Lucy, a quick intro to 16Ahead', html: '', text: 'Hi Lucy', date: null, opened: true, clicks: 2, contact: { firstName: '', lastName: '', name: 'Lucy Deland', email: 'lucy@inspiredcapital.com', company: '', phone: '' } };
  let sent: jasmine.SpyObj<SentService>;
  let data: jasmine.SpyObj<OutreachDataService>;

  async function open ( tip: any ) {
    sent = jasmine.createSpyObj<SentService>( 'SentService', ['getEmail', 'getTip'] );
    sent.getEmail.and.resolveTo( letter as any );
    sent.getTip.and.resolveTo( tip );
    data = jasmine.createSpyObj<OutreachDataService>( 'OutreachDataService', ['addContact'] );
    data.addContact.and.resolveTo( 'new-contact' );
    await TestBed.configureTestingModule( {
      imports: [SentLetterComponent],
      providers: [
        provideRouter( [] ),
        { provide: SentService, useValue: sent },
        { provide: OutreachDataService, useValue: data },
        { provide: OutreachAuthService, useValue: { getTenantId: () => of( 't1' ), isLoggedIn: () => of( true ), getUser: () => of( null ) } },
        { provide: WriteAccessService, useValue: { state: () => of( { canWrite: true } ) } },
      ],
    } ).compileComponents();
    const fixture = TestBed.createComponent( SentLetterComponent );
    fixture.componentRef.setInput( 'emailId', 'e1' );
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it( 'names the company from the domain, shows the tip and the next step', async () => {
    const fixture = await open( { contactId: '', company: 'Inspired Capital', companyGuessed: true, tip: 'Mention their seed portfolio.', action: '', task: '' } );
    const text = ( fixture.nativeElement as HTMLElement ).querySelector( '[data-cy="sent-before"]' )!.textContent || '';
    expect( text ).toContain( 'Inspired Capital' );
    expect( text ).toContain( 'from their email address' );
    expect( text ).toContain( 'Mention their seed portfolio.' );
    expect( text ).toContain( 'Clicked 2×' );
  } );

  it( 'offers Add to Network when they are not a contact, then the follow-up button', async () => {
    const fixture = await open( { contactId: '', company: 'Inspired Capital', companyGuessed: true, tip: '', action: '', task: '' } );
    const component = fixture.componentInstance;
    expect( component.addLabel ).toBe( 'Add Lucy to Network' );
    await component.addToNetwork();
    expect( data.addContact ).toHaveBeenCalledWith( 't1', jasmine.objectContaining( { firstName: 'Lucy', lastName: 'Deland', email: 'lucy@inspiredcapital.com', company: { name: 'Inspired Capital' } } ) );
    expect( component.contactId ).toBe( 'new-contact' );
  } );

  it( 'uses the contact the tip found, so the name opens Network', async () => {
    const fixture = await open( { contactId: 'c9', company: 'Inspired Capital', companyGuessed: false, tip: '', action: '', task: '' } );
    expect( fixture.componentInstance.contactId ).toBe( 'c9' );
  } );
} );
