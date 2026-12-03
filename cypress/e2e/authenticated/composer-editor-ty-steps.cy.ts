// Ty, 2026-12-03: paste text, try an image (upload fails), Code, back to Editor: the text was gone and
// nothing could be pasted any more.
const canvas = '[data-demo="email-editor-canvas"]';
const pasteText = ( text: string ) => cy.get( canvas ).click().then( ( $el ) => {
  const data = new DataTransfer();
  data.setData( 'text/plain', text );
  $el[0].dispatchEvent( new ClipboardEvent( 'paste', { clipboardData: data, bubbles: true, cancelable: true } ) );
} );

describe( 'Composer editor: Ty\'s steps', () => {
  beforeEach( () => {
    cy.intercept( 'GET', '**/api/account/summary*', { statusCode: 200, body: { success: true, data: { writeAccess: { outreach: true } } } } );
    cy.intercept( 'POST', '**firebasestorage.googleapis.com/**', { statusCode: 403, body: { error: { code: 403, message: 'Permission denied.' } } } );
    cy.loginAsTestUser( '/compose-email' );
    cy.get( canvas, { timeout: 20000 } ).should( 'exist' );
  } );

  it( 'keeps pasted text through a failed image, Code and back, and still takes a paste', () => {
    pasteText( 'Hi Martine, following up on our call.' );
    cy.get( canvas ).should( 'contain', 'Hi Martine' );
    cy.get( '#fileInput' ).selectFile( { contents: Cypress.Buffer.from( 'not really a png' ), fileName: 'logo.png', mimeType: 'image/png' }, { force: true } );
    cy.wait( 1500 );
    cy.contains( 'button.tool', 'Code' ).click();
    cy.get( 'textarea.code-editor' ).should( 'contain.value', 'Hi Martine' );
    cy.contains( 'button.tool', 'Editor' ).click();
    cy.get( canvas ).should( 'contain', 'Hi Martine' );
    pasteText( ' Second paste works.' );
    cy.get( canvas ).should( 'contain', 'Second paste works' );
  } );
} );
