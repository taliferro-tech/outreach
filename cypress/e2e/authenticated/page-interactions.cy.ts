// Button-level coverage for the authenticated pages, on top of the plain
// routing coverage in authenticated-flow.cy.ts. Scoped deliberately to
// buttons that are safe and meaningful to exercise for a brand-new test
// user with no seeded data (no drafts, no contacts, no connected mailbox):
// navigation, tab switching, and empty-state actions. Mutating actions
// (approve/reject/discard a draft, send a reply, sync a mailbox) aren't
// covered here - they only render once real draft/mailbox data exists, so
// testing them meaningfully needs seeded Firestore fixtures, not just the
// blanket API stub from cypress/support/e2e.ts.

// Drafts and Outbox (design_handoff_outreach_mail), from a stubbed bootstrap:
// one engaged follow-up, one first email, one approved email waiting to send.
describe('Mail pages', () => {
  const hours = (n: number) => new Date(Date.now() + n * 3600000).toISOString();
  const threads = [
    {
      id: 'theo', contactId: 'theo', contactName: 'Theodore Ricks-Freeman', companyName: 'The DC Voice', userLane: 'drafts',
      touchCount: 4, openCount: 3, clickCount: 8, lastSentAt: hours(-80), lastUpdated: hours(-2),
      draftSubject: 'Re: Forwarding to Don', draftBody: '<p>Hi Theodore,</p><p>Did Don get a chance to see it?</p><p>Happy to work around your week.</p>',
      strategySummary: 'He clicked the link 8 times but has not replied.',
    },
    {
      id: 'willy', contactId: 'willy', contactName: 'Willy Gevers', companyName: 'Gevers Wealth', userLane: 'drafts', origin: 'maya',
      touchCount: 0, openCount: 0, clickCount: 0, lastUpdated: hours(-72),
      draftSubject: 'Quick chat about client acquisition',
      // Stored before the AI footer was removed (2026-10-31): Drafts must not show it.
      draftBody: '<p>Hi Willy, a quick question.</p><p style="font-size:11px;color:#8a8f98;margin-top:12px;">Maya drafted this message, but the thinking and intent behind it came from a real person. She’s just better at putting it into words. Maya is TODD’s AI Marketing Director.</p>',
    },
    // The scanner loop of 2026-10-27: emailed 14 times today, never replied - held by the contact cap.
    {
      id: 'laurie', contactId: 'laurie', contactName: 'Laurie Klein', companyName: 'Kaizen Financial Advisors', emailAddress: 'laurie@kaizenfa.com', userLane: 'drafts',
      touchCount: 14, openCount: 20, clickCount: 62, lastSentAt: hours(-1), lastUpdated: hours(-1),
      replyDraftSubject: 'The follow-up you might be missing', replyDraftBody: '<p>Many businesses...</p>',
    },
    {
      id: 'brad', contactId: 'brad', contactName: 'Brad Aken', companyName: 'Agate Pass Investment', userLane: 'outbox', queueState: 'queued',
      touchCount: 1, scheduledAt: hours(2), draftSubject: 'Quick question about Agate Pass', draftBody: '<p>Hi Brad, would you be open to a call?</p>',
    },
  ];

  beforeEach(() => {
    // Matched on the path: the app adds ?ngsw-bypass=true to every request.
    // Like the server: once a draft is approved it leaves the list on the next load.
    const approved = new Set<string>();
    cy.intercept({ method: 'GET', pathname: '/api/outreach/signal-engine/bootstrap' }, (req) => {
      req.reply({ statusCode: 200, body: { success: true, message: '', data: { threads: threads.filter((thread) => !approved.has(thread.contactId)), summary: {}, generatedAt: new Date().toISOString() } } });
    }).as('bootstrap');
    // The test user can write, so the write gate lets the buttons through.
    cy.intercept('GET', '**/api/account/summary*', { statusCode: 200, body: { success: true, data: { writeAccess: { outreach: true } } } });
    cy.intercept({ method: 'POST', pathname: '/api/outreach/momentum-threads/*/approve-draft' }, (req) => {
      approved.add(String(req.url.split('/momentum-threads/')[1]).split('/')[0]);
      req.reply({ statusCode: 200, body: { success: true, data: { scheduledAt: hours(20) } } });
    }).as('approve');
    cy.intercept({ method: 'POST', pathname: '/api/outreach/momentum-threads/*/reject-draft' }, { statusCode: 200, body: { success: true, data: {} } }).as('rewrite');
    cy.intercept({ method: 'GET', pathname: '/api/outreach/drafts/recent-sends' }, { statusCode: 200, body: { success: true, data: { days: 7, capDays: 3, counts: { 'laurie@kaizenfa.com': { count: 14, lastSentAt: hours(-1) } } } } });
    cy.intercept({ method: 'POST', pathname: '/api/outreach/momentum-threads/*/discard-draft' }, (req) => {
      approved.add(String(req.url.split('/momentum-threads/')[1]).split('/')[0]);
      req.reply({ statusCode: 200, body: { success: true, data: {} } });
    }).as('discard');
    cy.intercept({ method: 'POST', pathname: '/api/outreach/momentum-threads/*/send-now' }, { statusCode: 200, body: { success: true, data: {} } }).as('sendNow');
    cy.intercept({ method: 'POST', pathname: '/api/outreach/momentum-threads/*/return-to-drafts' }, { statusCode: 200, body: { success: true, data: {} } }).as('moveBack');
  });

  it('Drafts puts people who engaged first, and the sidebar counts them', () => {
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.contains('.section-head h2', 'Follow-ups to people who engaged').parent().should('contain', '1');
    cy.get('[data-cy="draft-theo"]').should('contain', 'Follow-up · email 5').and('contain', 'Clicked 8×').and('contain', 'Why the Marketing Assistant wrote this');
    // One group at a time (2026-12-01): the others are a tap away at the top.
    cy.get('[data-cy="drafts-views"]').should('contain', 'Follow-ups').and('contain', 'First emails').and('contain', 'Held: emailed recently');
    cy.get('[data-cy="draft-willy"]').should('not.exist');
    cy.get('[data-cy="drafts-view-first"]').click();
    cy.contains('.section-head h2', 'First emails');
    cy.get('[data-cy="draft-willy"]').should('contain', 'First email').and('contain', 'No emails yet.');
    cy.contains('.sidebar__item', 'Drafts').find('.sidebar__badge').should('have.text', '3');
    cy.contains('.sidebar__item', 'Outbox').find('.sidebar__badge').should('have.text', '1');
  });

  it('holds drafts to people emailed in the last few days, and discards them all on confirm', () => {
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="drafts-view-first"]').click();
    cy.get('[data-cy="draft-approve-willy"]').should('not.be.disabled');
    cy.get('[data-cy="drafts-view-held"]').click();
    cy.get('[data-cy="drafts-held"]').should('contain', 'Held: emailed recently');
    cy.get('[data-cy="draft-laurie"]').should('contain', 'You emailed Laurie 14 times this week');
    cy.get('[data-cy="draft-held-laurie"]').should('contain', 'Held until');
    cy.get('[data-cy="draft-approve-laurie"]').should('be.disabled');
    cy.get('[data-cy="drafts-discard-held"]').click();
    cy.get('[data-cy="drafts-discard-held-confirm"]').click();
    cy.wait('@discard').its('request.url').should('contain', '/laurie/');
    cy.contains('.mail-toast', 'Discarded 1 drafts to people you emailed recently.');
  });

  it('never shows the old AI footer on a stored draft', () => {
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="drafts-view-first"]').click();
    cy.get('[data-cy="draft-willy"]').should('contain', 'Hi Willy, a quick question.')
      .and('not.contain', 'better at putting it into words').and('not.contain', 'Marketing Director');
  });

  it('Select checks drafts and approves & sends them together after a confirm, skipping held ones', () => {
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="drafts-select"]').click();
    cy.get('[data-cy="drafts-selectbar"]').should('contain', '0 selected');
    cy.get('[data-cy="draft-approve-willy"]').should('not.exist');
    cy.get('[data-cy="drafts-select-all"]').should('have.text', 'Select all 3').click();
    cy.get('[data-cy="drafts-selectbar"]').should('contain', '3 selected');
    // Laurie is held by the contact cap, so only two can send.
    cy.get('[data-cy="drafts-approve-selected"]').should('contain', 'Approve & send 2').click();
    cy.get('[data-cy="drafts-confirm-text"]').should('contain', 'Approve & send 2 drafts?').and('contain', '1 held or being rewritten stay here.');
    cy.get('[data-cy="drafts-bulk-confirm"]').click();
    cy.wait(['@approve', '@approve']);
    cy.get('@approve.all').should('have.length', 2);
    cy.get('[data-cy="draft-theo"]').should('not.exist');
    cy.get('[data-cy="draft-willy"]').should('not.exist');
    cy.get('[data-cy="draft-laurie"]').should('exist');
    cy.contains('.mail-toast', 'Approved 2 drafts.');
    cy.get('[data-cy="drafts-selectbar"]').should('not.exist');
  });

  it('Select deletes the checked drafts after a confirm, and a failed one stays checked', () => {
    cy.intercept({ method: 'POST', pathname: '/api/outreach/momentum-threads/theo/discard-draft' }, { statusCode: 500, body: { success: false, message: 'nope' } }).as('discardFail');
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="drafts-select"]').click();
    cy.get('[data-cy="draft-check-theo"]').check();
    cy.get('[data-cy="draft-check-willy"]').check();
    cy.get('[data-cy="draft-theo"]').should('have.class', 'is-checked');
    cy.get('[data-cy="drafts-delete-selected"]').should('contain', 'Delete 2').click();
    cy.get('[data-cy="drafts-confirm-text"]').should('contain', "Delete 2 drafts? This can't be undone.");
    cy.get('[data-cy="drafts-bulk-confirm"]').click();
    cy.wait(['@discard', '@discardFail']);
    cy.get('[data-cy="draft-willy"]').should('not.exist');
    cy.contains('.mail-toast', "Deleted 1 draft. 1 couldn't be deleted and are still checked.");
    cy.get('[data-cy="draft-check-theo"]').should('be.checked');
    cy.get('[data-cy="drafts-selectbar"]').should('contain', '1 selected');
  });

  // Email templates step 3 (2026-11-06): the Marketing Assistant's emails go out in Personal note; Select > Template changes it.
  it('labels the Marketing Assistant\'s email Personal note, and See it as sent shows it in the template', () => {
    cy.intercept({ method: 'POST', pathname: '/api/outreach/momentum-threads/willy/template-preview' }, {
      statusCode: 200,
      body: { success: true, data: { subject: 'Quick chat about client acquisition', html: '<html><body><p>Hi Willy, a quick question.</p><p>Gevers Wealth · 1 Main St</p></body></html>', templateId: 'personal-note', source: 'default', stale: false, fellBack: '' } },
    }).as('preview');
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="drafts-view-first"]').click();
    cy.get('[data-cy="draft-template-willy"]').should('have.text', 'Personal note');
    cy.get('[data-cy="draft-template-theo"]').should('not.exist');
    cy.get('[data-cy="draft-preview-willy"]').click();
    cy.wait('@preview');
    cy.get('[data-cy="drafts-preview"]').should('contain', 'To Willy Gevers').and('contain', 'Quick chat about client acquisition');
    // Sandboxed (no same-origin), so check what it was given rather than reaching inside.
    cy.get('[data-cy="drafts-preview-frame"]').should('have.attr', 'srcdoc').and('contain', '1 Main St');
    cy.get('[data-cy="drafts-preview"]').find('[aria-label="Close"]').click();
    cy.get('[data-cy="drafts-preview"]').should('not.exist');
  });

  it('Select > Template applies a designed template to the checked drafts, skipping replies', () => {
    cy.intercept({ method: 'POST', pathname: '/api/outreach/momentum-threads/*/template' }, (req) => {
      req.reply({ statusCode: 200, body: { success: true, data: { contactId: 'x', draftTemplate: { templateId: req.body.templateId }, needs: [] } } });
    }).as('template');
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="drafts-select"]').click();
    cy.get('[data-cy="drafts-select-all"]').click();
    cy.get('[data-cy="drafts-template-selected"]').should('contain', 'Template 3').click();
    cy.get('[data-cy="drafts-template-choice"]').should('contain', 'Send 3 drafts in');
    cy.get('[data-cy="drafts-template-personal-note"]').should('have.attr', 'aria-checked', 'true');
    cy.get('[data-cy="drafts-template-promotion"]').click().should('have.attr', 'aria-checked', 'true');
    cy.get('[data-cy="drafts-template-choice"]').should('contain', 'A sale or offer with a code.');
    cy.get('[data-cy="drafts-template-apply"]').click();
    cy.wait(['@template', '@template']);
    cy.get('@template.all').should('have.length', 2).then((calls: any) => {
      expect(calls.map((call: any) => call.request.body.templateId)).to.deep.equal(['promotion', 'promotion']);
      expect(calls.map((call: any) => call.request.url).join(' ')).not.to.contain('/laurie/');
    });
    cy.contains('.mail-toast', '2 drafts will go out as Promotion.').and('contain', '1 draft is a reply, which stay as written.');
    cy.get('[data-cy="drafts-selectbar"]').should('not.exist');
  });

  it('Select > Template says what the profile needs when templates can\'t be used yet', () => {
    cy.intercept({ method: 'POST', pathname: '/api/outreach/momentum-threads/*/template' }, {
      statusCode: 400, body: { success: false, error: 'brand_incomplete', message: 'Add a mailing address in your profile. Marketing email must show one. Then templates can be used.' },
    }).as('template');
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="drafts-select"]').click();
    cy.get('[data-cy="draft-check-willy"]').check();
    cy.get('[data-cy="drafts-template-selected"]').click();
    cy.get('[data-cy="drafts-template-apply"]').click();
    cy.wait('@template');
    cy.get('[data-cy="drafts-template-error"]').should('contain', 'Add a mailing address').find('a').should('have.attr', 'href', 'https://app.16ahead.com/update-profile');
    cy.get('[data-cy="draft-check-willy"]').should('be.checked');
  });

  it('Read full email opens the whole message', () => {
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="draft-theo"]').within(() => {
      cy.contains('button', 'Read full email').click();
      cy.contains('Your signature is added when it sends.');
      cy.contains('button', 'Show less');
    });
  });

  it('Approve moves it to Outbox with a toast', () => {
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="drafts-view-first"]').click();
    cy.get('[data-cy="draft-approve-willy"]').click();
    cy.wait('@approve');
    cy.get('[data-cy="draft-willy"]').should('not.exist');
    cy.contains('.mail-toast', 'Approved. Sends').find('a').should('have.text', 'View in Outbox');
  });

  it('Ask Maya to rewrite shows her working', () => {
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="draft-rewrite-theo"]').click();
    cy.wait('@rewrite').its('request.body').should('deep.include', { draftKind: 'outbound' });
    cy.get('[data-cy="draft-theo"]').should('contain', 'The Marketing Assistant is rewriting this with a different angle.');
  });

  it('Discard can be undone', () => {
    cy.loginAsTestUser('/drafts');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="drafts-view-first"]').click();
    cy.get('[data-cy="draft-willy"]').find('button[aria-label="More actions"]').click();
    cy.get('[data-cy="draft-discard-willy"]').click();
    cy.get('[data-cy="draft-willy"]').should('not.exist');
    cy.contains('.mail-toast button', 'Undo').click();
    cy.get('[data-cy="draft-willy"]').should('exist');
  });

  it('Outbox opens a row to send now or move it back', () => {
    cy.loginAsTestUser('/outbox');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="outbox-brad"]').should('contain', 'Brad Aken').and('contain', 'In 2 hours');
    cy.get('[data-cy="outbox-brad"] .outbox__summary').click();
    cy.get('[data-cy="outbox-brad"]').should('contain', 'Hi Brad, would you be open to a call?');
    cy.get('[data-cy="outbox-move-back-brad"]').click();
    cy.wait('@moveBack');
    cy.contains('.mail-toast', "Moved back to Drafts. It won't send until you approve it again.");
  });

  it('Send now sends it and says so', () => {
    cy.loginAsTestUser('/outbox');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="outbox-brad"] .outbox__summary').click();
    cy.get('[data-cy="outbox-send-now-brad"]').click();
    cy.wait('@sendNow');
    cy.contains('.mail-toast', 'Sending to Brad Aken now.');
  });

  it('Up next lists who the Marketing Assistant will contact next', () => {
    cy.loginAsTestUser('/up-next');
    cy.wait('@bootstrap', { timeout: 20000 });
    cy.get('[data-cy="up-next"]').should('contain', 'Up next');
    cy.contains('Theodore Ricks-Freeman');
  });
});

// Maya settings (2026-10-27): when her emails send, on/off, and her limits.
describe('Maya settings', () => {
  const settings = { enabled: true, emailDraftingEnabled: true, startHour: 6, timezone: 'America/Los_Angeles', autoSendMode: 'off', autoSendSince: '',
    openTasks: { count: 10, limit: 10 }, draftsWaiting: { count: 55, limit: 100 } };

  beforeEach(() => {
    cy.intercept('GET', '**/api/account/summary*', { statusCode: 200, body: { success: true, data: { writeAccess: { outreach: true } } } });
    cy.intercept({ method: 'GET', pathname: '/api/outreach/maya-settings' }, { statusCode: 200, body: { success: true, data: settings } }).as('settings');
    cy.intercept({ method: 'PUT', pathname: '/api/outreach/maya-settings' }, (req) => req.reply({ statusCode: 200, body: { success: true, data: { ...settings, ...req.body, autoSendSince: new Date().toISOString() } } })).as('save');
    // Run the Marketing Assistant + Catalyst drafting duty (moved from the hub's Admin page, 2026-11-24).
    cy.intercept({ method: 'GET', pathname: '/api/momentum/approval-policy' }, { statusCode: 200, body: { success: true, data: { approvalPolicy: {} } } });
    cy.intercept({ method: 'GET', pathname: '/api/momentum/cockpit-activity' }, { statusCode: 200, body: { success: true, data: { items: [] } } }).as('activity');
    cy.intercept({ method: 'GET', pathname: '/api/momentum/maya-batches/drafting-duty-time-presets' }, { statusCode: 200, body: { success: true, data: { presets: [
      { key: 'now', label: 'Now (10 AM local)', simulatedNow: null },
      { key: 'start_of_window', label: 'Start of window (6 AM local)', simulatedNow: '2026-11-24T14:00:00.000Z' },
    ] } } }).as('presets');
    // Bulk sending card (2026-11-24): nothing requested yet; the connected inbox is the default sender.
    cy.intercept({ method: 'GET', pathname: '/api/outreach/provisioning' }, { statusCode: 200, body: { success: true, data: { provisioningStatus: 'not_requested', senderEmail: '', domain: '', notes: '' } } }).as('provisioning');
    cy.intercept({ method: 'GET', pathname: '/api/outreach/mailboxes' }, { statusCode: 200, body: { success: true, message: '', data: [{ id: 'm1', emailAddress: 'ty@acme.com', isPrimary: true, status: 'connected' }] } });
  });

  it('requests bulk sending and shows it waiting for approval', () => {
    cy.intercept({ method: 'POST', pathname: '/api/outreach/provisioning/request' }, (req) => req.reply({ statusCode: 200, body: { success: true, data: { tenantId: 't1', provisioningStatus: 'requested', senderEmail: req.body.senderEmail, domain: req.body.domain, requestedAt: '2026-11-24T18:00:00.000Z' } } })).as('request');
    cy.loginAsTestUser('/maya-settings#bulk-sending');
    cy.wait('@provisioning', { timeout: 20000 });
    cy.get('[data-cy="bulk-sending-status"]').should('contain', 'Not requested');
    cy.get('[data-cy="bulk-sending-request"]').click();
    cy.get('[data-cy="bulk-sending-email"]').should('have.value', 'ty@acme.com');
    cy.get('[data-cy="bulk-sending-domain"]').should('have.value', 'acme.com');
    cy.get('[data-cy="bulk-sending-email"]').clear().type('not-an-email');
    cy.get('[data-cy="bulk-sending-submit"]').should('be.disabled');
    cy.get('[data-cy="bulk-sending-email"]').clear().type('news@acme.com');
    cy.get('[data-cy="bulk-sending-notes"]').type('Launch week');
    cy.get('[data-cy="bulk-sending-submit"]').click();
    cy.wait('@request').its('request.body').should('include', { senderEmail: 'news@acme.com', domain: 'acme.com', notes: 'Launch week' });
    cy.get('[data-cy="bulk-sending-status"]').should('contain', 'Waiting for approval (requested Nov');
    cy.get('[data-cy="bulk-sending-request"]').should('not.exist');
  });

  it('shows an approved sender', () => {
    cy.intercept({ method: 'GET', pathname: '/api/outreach/provisioning' }, { statusCode: 200, body: { success: true, data: { provisioningStatus: 'provisioned', senderEmail: 'news@acme.com' } } }).as('provisioning');
    cy.loginAsTestUser('/maya-settings');
    cy.wait('@provisioning', { timeout: 20000 });
    cy.get('[data-cy="bulk-sending-status"]').should('contain', 'Approved — sending from news@acme.com');
    cy.get('[data-cy="bulk-sending-request"]').should('not.exist');
  });

  it('shows what will stop her, and sets when her emails send', () => {
    cy.loginAsTestUser('/maya-settings');
    cy.wait('@settings', { timeout: 20000 });
    cy.get('[data-cy="maya-open-tasks"]').should('have.class', 'is-full').and('contain', "It won't plan a new day");
    cy.get('[data-cy="maya-drafts-waiting"]').should('contain', '55');
    cy.get('[data-cy="maya-mode-off"]').should('have.attr', 'aria-checked', 'true');
    cy.get('[data-cy="maya-mode-noon"]').click();
    cy.wait('@save').its('request.body').should('deep.equal', { autoSendMode: 'noon' });
    cy.contains('.saved', 'It applies to drafts the Marketing Assistant writes from now on.');
    cy.contains('.note', 'Only drafts the Marketing Assistant writes from then on send by themselves');
  });

  it('runs the Marketing Assistant and Catalyst drafting duty for your workspace', () => {
    cy.intercept({ method: 'POST', pathname: '/api/momentum/maya-batches/run' }, { statusCode: 200, body: { success: true, message: 'The Marketing Assistant run started and completed.', data: { runId: 'run-1', skipped: false, result: { selectedCount: 3, dailyDraftTarget: 100, mayaBatchId: '2026-11-24' } } } }).as('run');
    cy.intercept({ method: 'POST', pathname: '/api/momentum/maya-batches/run-drafting-duty' }, { statusCode: 403, body: { success: false, error: 'APP_PURCHASE_REQUIRED', message: 'Running the Marketing Assistant needs the 16Ahead Suite or the Marketing Assistant app subscription.' } }).as('duty');
    cy.loginAsTestUser('/maya-settings');
    cy.wait('@settings', { timeout: 20000 });
    cy.get('[data-cy="maya-run-no-activity"]').should('contain', 'No Marketing Assistant batch activity for your workspace yet');
    cy.get('[data-cy="maya-run-now"]').click();
    cy.wait('@run').its('request.body').should('have.property', 'tenantId');
    cy.get('[data-cy="maya-run-status"]').should('contain', 'The Marketing Assistant run started and completed.');
    cy.wait('@presets');
    cy.get('[data-cy="maya-drafting-duty-time"]').select('Start of window (6 AM local)');
    cy.get('[data-cy="maya-drafting-duty-run"]').click();
    cy.wait('@duty').its('request.body').should('include', { simulatedNow: '2026-11-24T14:00:00.000Z', ignoreWindow: false });
    cy.get('[data-cy="maya-drafting-duty-status"]').should('contain', 'needs the 16Ahead Suite or the Marketing Assistant app subscription');
  });

  it('is in the sidebar under Maya, and Drafts links to it', () => {
    cy.loginAsTestUser('/drafts');
    cy.get('[data-cy="drafts-maya-settings"]', { timeout: 20000 }).click();
    cy.location('pathname').should('eq', '/maya-settings');
    cy.contains('.sidebar__item.is-active', 'Settings');
  });
});

describe('Inbox Access buttons', () => {
  // The inbox moved to /inbox (Outreach Inbox 2026); this page is settings only.
  it('is the Inbox settings page once an inbox is connected', () => {
    cy.intercept('GET', '**/api/outreach/mailboxes*', { statusCode: 200, body: { success: true, data: [
      { id: 'm1', emailAddress: 'ada@analytical.co', provider: 'gmail', isPrimary: true, auth: { mode: 'oauth' }, imap: {}, smtp: {} },
    ] } });
    cy.loginAsTestUser('/inbox-access');
    cy.location('pathname', { timeout: 15000 }).should('eq', '/inbox-access');
    cy.contains('h1', 'Inbox settings', { timeout: 15000 }).should('be.visible');
  });

  // "Sending from" (2026-10-26): pick the From address; one SendGrid can't send as goes "via TODD".
  it('shows which address mail is sent from, and switches it', () => {
    cy.intercept('GET', '**/api/outreach/mailboxes*', { statusCode: 200, body: { success: true, data: [
      { id: 'm1', emailAddress: 'ty@taliferro.tech', provider: 'gmail', isPrimary: true, auth: { mode: 'oauth' }, imap: {}, smtp: {} },
    ] } });
    const notReady = { sendsFrom: 'ty@taliferro.com', sendsFromStatus: 'not_ready', repliesTo: 'ty@taliferro.tech', relayFrom: 'outreach@taliferro.tech',
      options: [{ email: 'ty@taliferro.com', status: 'not_ready' }, { email: 'ty@taliferro.tech', status: 'ready' }] };
    cy.intercept({ method: 'GET', pathname: '/api/outreach/sending-settings' }, { statusCode: 200, body: { success: true, data: notReady } });
    cy.intercept({ method: 'PUT', pathname: '/api/outreach/sending-settings' }, { statusCode: 200, body: { success: true, data: { ...notReady, sendsFrom: 'ty@taliferro.tech', sendsFromStatus: 'ready' } } }).as('setSendsFrom');
    cy.loginAsTestUser('/inbox-access');
    cy.get('[data-cy="sending-from-status"]').should('contain', 'Not set up for sending').and('contain', 'via 16Ahead').and('contain', 'outreach@taliferro.tech');
    cy.get('[data-cy="sending-from-select"]').select('ty@taliferro.tech');
    cy.wait('@setSendsFrom').its('request.body').should('deep.equal', { sendsFrom: 'ty@taliferro.tech' });
    cy.get('[data-cy="sending-from-status"]').should('contain', 'Ready to send').and('contain', 'ty@taliferro.tech');
  });

  // With nothing connected it's the guided first connect (design_handoff_outreach_onboarding 2).
  it('guides the first connect when no inbox is connected', () => {
    cy.loginAsTestUser('/inbox-access');
    cy.location('pathname', { timeout: 15000 }).should('eq', '/inbox-access');
    cy.contains('h1', 'Connect the inbox you send from').should('be.visible');
  });
});

describe('Catalyst (email-processor) empty-state buttons', () => {
  beforeEach(() => {
    cy.loginAsTestUser('/email-processor');
    cy.location('pathname', { timeout: 15000 }).should('eq', '/email-processor');
    // A brand-new test user has no contacts, so the empty-state CTA
    // ("Catalyst needs contacts to work") is what actually renders.
    cy.contains('h2', 'Catalyst needs contacts to work').should('be.visible');
  });

  // Contacts live in the Network app, so both open it in a new tab.
  it('"Go to Network" opens Network\'s contact list', () => {
    cy.contains('a', 'Go to Network').should('have.attr', 'href', 'https://network.16ahead.com/contact-list').and('have.attr', 'target', '_blank');
  });

  it('"Import Contacts" opens Network\'s import', () => {
    cy.contains('a', 'Import Contacts').should('have.attr', 'href', 'https://network.16ahead.com/contact-import').and('have.attr', 'target', '_blank');
  });
});
