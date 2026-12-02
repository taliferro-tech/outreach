// The composer's editor (Ty, 2026-12-01): pasted email HTML has to show as the email, and Send test is on every email.
const canvas = '[data-demo="email-editor-canvas"]';

describe( 'Composer editor', () => {
  beforeEach( () => {
    cy.intercept( 'GET', '**/api/account/summary*', { statusCode: 200, body: { success: true, data: { writeAccess: { outreach: true } } } } );
  } );

  it( 'keeps HTML pasted in Code view when you switch back to the editor', () => {
    cy.loginAsTestUser( '/compose-email' );
    cy.get( canvas, { timeout: 20000 } ).should( 'exist' );
    cy.contains( 'button.tool', 'Code' ).click();
    cy.fixture( 'pasted-email.html' ).then( ( html: string ) => cy.get( 'textarea.code-editor' ).invoke( 'val', html ).trigger( 'input' ) );
    cy.contains( 'button.tool', 'Editor' ).click();
    cy.get( canvas ).should( 'contain', 'Hi Aaron' );
    cy.contains( 'button.tool', 'Code' ).click();
    cy.get( 'textarea.code-editor' ).should( 'contain.value', 'Hi Aaron' );
  } );

  it( 'shows HTML source pasted into the editor as the email, even when the clipboard also has a code editor\'s highlighting', () => {
    cy.loginAsTestUser( '/compose-email' );
    cy.get( canvas, { timeout: 20000 } ).should( 'exist' );
    cy.fixture( 'pasted-email.html' ).then( ( source: string ) => {
      cy.get( canvas ).click().then( ( $el ) => {
        const data = new DataTransfer();
        data.setData( 'text/plain', source );
        data.setData( 'text/html', '<meta charset="utf-8"><div style="color:#ccc;background:#1f1f1f;white-space:pre"><span>&lt;table&gt;</span></div>' );
        $el[0].dispatchEvent( new ClipboardEvent( 'paste', { clipboardData: data, bubbles: true, cancelable: true } ) );
      } );
    } );
    cy.get( canvas ).should( 'contain', 'Hi Aaron' ).and( 'not.contain', '<table' );
    cy.get( `${ canvas } table` ).should( 'exist' );
    // The signature logo keeps its 64 px; it isn't stretched to full width.
    cy.get( `${ canvas } img[alt="Logo"]` ).should( 'have.css', 'width', '64px' );
  } );

  it( 'has Send test on a new email', () => {
    cy.loginAsTestUser( '/compose-email' );
    cy.get( '[data-testid="composer-send-test-btn"]', { timeout: 20000 } ).should( 'exist' );
  } );
} );
