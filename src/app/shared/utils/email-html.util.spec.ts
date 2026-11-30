import { scrubEmailHtml, unlinkPlaceholders } from './email-html.util';

describe( 'scrubEmailHtml (Drafts preview, 2026-11-04)', () => {
  it( 'keeps inline styles, so the signature looks as it will when sent', () => {
    const html = scrubEmailHtml( '<p>Hi Jim,</p><table><tr><td style="background:#1f4e8c;color:#fff;border-radius:50%">TT</td><td><strong style="font-size:18px">Marketing Assistant to Ty Showers</strong></td></tr></table>' );
    expect( html ).toContain( 'style="background:#1f4e8c;color:#fff;border-radius:50%"' );
    expect( html ).toContain( 'style="font-size:18px"' );
  } );

  it( 'drops anything that runs, submits or navigates', () => {
    const html = scrubEmailHtml( '<p onclick="steal()">Hi</p><script>steal()</script><a href="javascript:steal()">x</a><iframe src="https://x"></iframe><form><input></form><a href="https://16ahead.com">ok</a>' );
    expect( html ).not.toContain( 'onclick' );
    expect( html ).not.toContain( '<script' );
    expect( html ).not.toContain( 'javascript:' );
    expect( html ).not.toContain( '<iframe' );
    expect( html ).not.toContain( '<form' );
    expect( html ).toContain( 'href="https://16ahead.com"' );
  } );

  it( 'nothing in, nothing out', () => {
    expect( scrubEmailHtml( '' ) ).toBe( '' );
    expect( scrubEmailHtml( null ) ).toBe( '' );
  } );
} );

describe( 'send-time placeholder links in previews (2026-11-29)', () => {
  const signature = '<p>Hi</p><a href="maya-session-link" style="color:#fff">Talk to me about this email</a> <a href="taliferro-tech-unsubscribe">Unsubscribe</a> <a href="https://16ahead.com">16Ahead</a>';

  it( 'Drafts preview keeps the button text but not the 404 link', () => {
    const out = scrubEmailHtml( signature );
    expect( out ).toContain( 'Talk to me about this email' );
    expect( out ).not.toContain( 'maya-session-link' );
    expect( out ).not.toContain( 'taliferro-tech-unsubscribe' );
    expect( out ).toContain( 'href="https://16ahead.com"' );
  } );

  it( 'Outbox preview string form does the same', () => {
    const out = unlinkPlaceholders( signature );
    expect( out ).not.toContain( 'maya-session-link' );
    expect( out ).toContain( 'style="color:#fff"' );
    expect( out ).toContain( 'href="https://16ahead.com"' );
  } );

  it( 'scrubEmailHtml unlinks the send-time placeholders, so Drafts never opens a missing page', () => {
    const out = scrubEmailHtml( '<p>Hi</p><a href="maya-session-link">Talk to me about this email</a> <a href="https://16ahead.com">16Ahead</a>' );
    expect( out ).not.toContain( 'maya-session-link' );
    expect( out ).toContain( 'Talk to me about this email' );
    expect( out ).toContain( 'href="https://16ahead.com"' );
  } );
} );
