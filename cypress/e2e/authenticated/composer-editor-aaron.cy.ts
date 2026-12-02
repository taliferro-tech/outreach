// Ty, 2026-12-02: this exact email pasted into the editor "disappears".
const canvas = '[data-demo="email-editor-canvas"]';
const paste = ( source: string, html?: string ) => cy.get( canvas ).click().then( ( $el ) => {
  const data = new DataTransfer();
  data.setData( 'text/plain', source );
  if ( html ) data.setData( 'text/html', html );
  $el[0].dispatchEvent( new ClipboardEvent( 'paste', { clipboardData: data, bubbles: true, cancelable: true } ) );
} );

describe( 'Composer editor: Aaron email', () => {
  beforeEach( () => {
    cy.intercept( 'GET', '**/api/account/summary*', { statusCode: 200, body: { success: true, data: { writeAccess: { outreach: true } } } } );
    cy.loginAsTestUser( '/compose-email' );
    cy.get( canvas, { timeout: 20000 } ).should( 'exist' );
  } );

  it( 'plain text paste stays after a few seconds', () => {
    cy.fixture( 'pasted-email-aaron.html' ).then( ( s: string ) => paste( s ) );
    cy.get( canvas ).should( 'contain', 'Hi Aaron' );
    cy.wait( 4000 );
    cy.get( canvas ).should( 'contain', 'Hi Aaron' ).and( 'contain', 'Thanks for considering it' );
    cy.get( canvas ).then( ( $el ) => cy.writeFile( 'cypress/tmp-aaron-1.html', $el[0].innerHTML ) );
  } );

  it( 'paste with VS Code highlighting stays', () => {
    cy.fixture( 'pasted-email-aaron.html' ).then( ( s: string ) => paste( s, '<meta charset="utf-8"><div style="color:#ccc;background:#1f1f1f;white-space:pre"><span>&lt;div&gt;</span></div>' ) );
    cy.wait( 4000 );
    cy.get( canvas ).should( 'contain', 'Hi Aaron' );
  } );

  it( 'paste into an editor that already has text', () => {
    cy.get( canvas ).click().type( 'hello there{enter}' );
    cy.fixture( 'pasted-email-aaron.html' ).then( ( s: string ) => paste( s ) );
    cy.wait( 4000 );
    cy.get( canvas ).then( ( $el ) => cy.writeFile( 'cypress/tmp-aaron-3.html', $el[0].innerHTML ) );
    cy.get( canvas ).should( 'contain', 'Hi Aaron' );
  } );
} );
