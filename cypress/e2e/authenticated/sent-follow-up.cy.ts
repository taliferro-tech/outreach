// Ty, 2026-12-02: go through Sent, see whether a follow-up is planned, have the Marketing Assistant
// write one, land in the editor with the contact's angle there to see or set.
const NOW = new Date().toISOString();
const EMAIL = { id: 'sent-1', to: 'aaron@tcv.example', contactId: 'c-aaron', contactName: 'Aaron Ford', subject: 'Backing for a City contract', status: 'sent', sentAt: NOW, date: NOW, openCount: 1 };

function stubSent ( thread: Record<string, unknown> | null ) {
  cy.intercept( 'GET', '**/api/account/summary*', { statusCode: 200, body: { success: true, data: { writeAccess: { outreach: true } } } } );
  cy.intercept( 'GET', '**/outreach/sent-emails?*', { statusCode: 200, body: { success: true, data: { records: [EMAIL] } } } );
  cy.intercept( 'GET', '**/outreach/sent-emails/sent-1?*', { statusCode: 200, body: { success: true, data: {
    id: 'sent-1', contactId: 'c-aaron', to: EMAIL.to, from: '', fromName: '', subject: EMAIL.subject, html: '', text: 'Not sure you caught my earlier notes.', date: NOW, opened: true, clicks: 0,
    contact: { firstName: 'Aaron', lastName: 'Ford', name: 'Aaron Ford', email: EMAIL.to, company: 'TCV', phone: '' },
  } } } );
  cy.intercept( 'GET', '**/outreach/sent-emails/sent-1/tip*', { statusCode: 200, body: { success: true, data: { company: 'TCV', contactId: 'c-aaron' } } } );
  cy.intercept( 'GET', '**/outreach/signal-engine/bootstrap*', { statusCode: 200, body: { success: true, data: { threads: thread ? [thread] : [], counts: { needsYou: 0, drafts: 0, outbox: 0 } } } } );
}

describe( 'Sent: follow-up status, then the follow-up in the editor with its angle', () => {
  it( 'says when the Marketing Assistant follows up', () => {
    const next = new Date( Date.now() + 2 * 86400000 ).toISOString();
    stubSent( { contactId: 'c-aaron', emailAddress: EMAIL.to, nextActionAt: next, companyName: 'TCV' } );
    cy.loginAsTestUser( '/sent/sent-1' );
    cy.get( '[data-cy="sent-letter-plan"]', { timeout: 20000 } ).should( 'contain', 'The Marketing Assistant follows up' );
  } );

  it( 'says nothing is planned, drafts the follow-up and opens it in the editor, where the angle can be set', () => {
    stubSent( { contactId: 'c-aaron', emailAddress: EMAIL.to, companyName: 'TCV' } );
    cy.intercept( 'POST', '**/outreach/momentum-threads/draft-assist*', { statusCode: 200, body: { success: true, data: { contactId: 'c-aaron', draftSubject: 'Re: Backing for a City contract', draftBody: '<p>Hi Aaron, a quick follow-up.</p>' } } } ).as( 'draft' );
    cy.intercept( 'POST', '**/outreach/momentum-threads/c-aaron/composer-handoff*', { statusCode: 200, body: { success: true, data: { reviewRoute: '/compose-email?handoffId=h-1' } } } ).as( 'handoff' );
    cy.intercept( 'GET', '**/composer-handoffs/h-1*', { statusCode: 200, body: { success: true, message: '', data: {
      id: 'h-1', source: 'signal_engine_thread', returnRoute: '/drafts',
      selectedContacts: [{ id: 'c-aaron', firstName: 'Aaron', lastName: 'Ford', email: EMAIL.to, emailAddresses: [{ emailAddress: EMAIL.to }] }],
      threadContext: { contactId: 'c-aaron', threadId: 'c-aaron', recipientEmail: EMAIL.to, companyName: 'TCV' },
      emailData: { subject: 'Re: Backing for a City contract', body: '<p>Hi Aaron, a quick follow-up.</p>', contactName: 'Aaron Ford' },
    } } } );
    cy.loginAsTestUser( '/sent/sent-1' );
    cy.get( '[data-cy="sent-letter-plan"]', { timeout: 20000 } ).should( 'contain', 'Nothing planned yet' );
    cy.get( '[data-cy="sent-letter-follow-up"]' ).click();
    cy.wait( '@draft' );
    cy.wait( '@handoff' );
    cy.location( 'pathname', { timeout: 15000 } ).should( 'eq', '/compose-email' );
    cy.get( '[data-testid="composer-angle"]', { timeout: 20000 } ).within( () => {
      cy.contains( 'button', 'Investor' ).click();
      cy.contains( 'button', 'Investor' ).should( 'have.attr', 'aria-pressed', 'true' );
    } );
  } );
} );
