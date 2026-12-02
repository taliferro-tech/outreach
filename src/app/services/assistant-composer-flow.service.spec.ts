import { of } from 'rxjs';
import { AssistantComposerFlowService } from './assistant-composer-flow.service';

/** The composer's General Assistant panel (Ty, 2026-12-01: a rewrite of a template with no recipient got "I couldn't find that contact"). */
describe( 'AssistantComposerFlowService.draftFromChat', () => {
  const pageContext: any = { composerContext: { hasDraftContent: true, currentSubject: 'Backing for a City contract', currentHtml: '<p>Not sure you caught my earlier notes.</p>' } };
  let emailService: any;
  let outreachApi: any;
  let service: AssistantComposerFlowService;

  beforeEach( () => {
    emailService = { generateEmailDraftFromEditor: jasmine.createSpy( 'generate' ).and.returnValue( of( { subject: 'Backing for a City contract', body: 'What it is: ...' } ) ) };
    outreachApi = {
      listOutreachContacts: jasmine.createSpy( 'list' ).and.returnValue( of( { data: [] } ) ),
      getOutreachContactById: () => of( { data: null } ),
      getOutreachContactByEmail: () => of( { data: null } ),
    };
    const helper: any = { normalizeAssistantHtml: ( h: string ) => h, convertMarkdownToHtml: ( m: string ) => m };
    const data: any = { getContact: async () => null };
    service = new AssistantComposerFlowService( emailService, helper, data, outreachApi );
  } );

  it( 'rewrites the email when nobody is named and there is no recipient', async () => {
    const out = await service.draftFromChat( { prompt: 'Can you rewrite the email, keeping the spirit but making sure we cover What is it? What do I get? Why does it matter? Price and terms? Next step?', pageContext, userId: 'u', tenantId: 't' } );
    expect( emailService.generateEmailDraftFromEditor ).toHaveBeenCalled();
    expect( out.payload?.body ).toContain( 'What it is' );
    expect( out.messageHtml ).toContain( 'revised version' );
  } );

  it( 'asks who it is when a named person is not in Network', async () => {
    const out = await service.draftFromChat( { prompt: 'Write an email to Aaron Ford about the contract', pageContext, userId: 'u', tenantId: 't' } );
    expect( emailService.generateEmailDraftFromEditor ).not.toHaveBeenCalled();
    expect( out.messageHtml ).toContain( "couldn't find that contact" );
  } );

  it( 'drafts for the person given in reply even when they are not in Network yet', async () => {
    const out = await service.draftFromChat( { prompt: "Write an email to Aaron Ford about the contract\n\nWho it's for: aford@tcv.com Aaron Ford TCV Partner", pageContext, userId: 'u', tenantId: 't', allowUnknownRecipient: true } );
    expect( emailService.generateEmailDraftFromEditor ).toHaveBeenCalled();
    expect( out.payload ).toBeTruthy();
  } );
} );
