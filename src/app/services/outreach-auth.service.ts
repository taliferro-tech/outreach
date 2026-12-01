import { Injectable } from '@angular/core';
import {
  Auth,
  getAuth,
  onAuthStateChanged,
  signInWithCustomToken,
  signOut,
  User,
} from 'firebase/auth';
import { doc, getDoc, getFirestore } from 'firebase/firestore';
import { Observable, shareReplay, switchMap, tap, of } from 'rxjs';
import { hostedLoginUrl } from '@taliferro/ui/platform/hosted-login.model';
import { environment } from '../../environments/environment';

/**
 * The workspace id lookup must never hang a page (daily check, 2026-12-01: Outreach /maya-settings and
 * Marketing /marketing-employee sat on "Loading..." on iPhone). The browser's Firestore read of users/{uid}
 * gets 4 seconds; if it stalls or fails, the server answers from the same record (GET /api/account/workspace).
 */
export async function workspaceIdWithFallback (
  uid: string,
  readFirestore: () => Promise<string>,
  idToken: () => Promise<string | undefined>,
  backendURL: string,
): Promise<{ tenantId: string; sure: boolean }> {
  try {
    const tenantId = await Promise.race( [
      readFirestore(),
      new Promise<never>( ( _resolve, reject ) => setTimeout( () => reject( new Error( 'firestore_timeout' ) ), 4000 ) ),
    ] );
    return { tenantId: tenantId || uid, sure: true };
  } catch { /* stalled or failed: ask the server */ }
  try {
    const token = await idToken();
    if ( token ) {
      const res = await fetch( `${ backendURL }/account/workspace`, { headers: { Authorization: `Bearer ${ token }` } } );
      const json = await res.json().catch( () => null );
      const tenantId = String( json?.data?.tenantId || '' ).trim();
      if ( res.ok && tenantId ) return { tenantId, sure: true };
    }
  } catch { /* fall through */ }
  // Neither answered: the uid lets an owner work; not cached, so the next page load tries again.
  return { tenantId: uid, sure: false };
}


/**
 * Auth service for the standalone Outreach app. Sign-in itself no longer
 * happens here - it redirects to TODD's hosted login
 * (todd.taliferro.tech/login), the same page network-ios/pulse-ios open
 * via TODDAuthKit's HostedLogin (ASWebAuthenticationSession), so every
 * TODD client presents the identical sign-in screen instead of each
 * maintaining its own copy of Google/Apple/email-link/phone code that can
 * drift out of sync. This service only holds the two things every client
 * still needs locally: completing the redirect back from that page, and
 * tenant/session reads.
 *
 * Mirrors the exact same resolution TODD's own `AuthService` uses
 * (`resolveAssignedTenantId`) and that Network client's `AuthService.swift`
 * already reimplements: `users/{uid}.companyId` if set, else the uid
 * itself is the tenant. Keeping this identical across TODD, Network client,
 * and this app is deliberate - three independent reimplementations of the
 * same rule is fine; three different *rules* would silently fragment
 * which tenant a user lands in depending which client they signed in
 * from.
 */
@Injectable( { providedIn: 'root' } )
export class OutreachAuthService {
  private get auth (): Auth {
    return getAuth();
  }

  private userId$?: Observable<string>;
  private tenantId$?: Observable<string>;
  private cachedTenantId: string | null = null;

  private readonly pendingLoginStorageKey = 'outreach_hosted_login_pending';

  getUser (): Observable<User | null> {
    return new Observable( ( subscriber ) => {
      const unsubscribe = onAuthStateChanged( this.auth, ( user ) => subscriber.next( user ) );
      return unsubscribe;
    } );
  }

  /** Matches TODD's own AuthService.getUserId() shape - components ported
   * from features/contact/* call this by name, so keeping the signature
   * identical means the rest of a component's logic ports unchanged. */
  getUserId (): Observable<string> {
    if ( !this.userId$ ) {
      this.userId$ = new Observable<string>( ( subscriber ) => {
        const unsubscribe = onAuthStateChanged( this.auth, ( user ) => subscriber.next( user?.uid || '' ) );
        return unsubscribe;
      } ).pipe( shareReplay( { bufferSize: 1, refCount: false } ) );
    }
    return this.userId$;
  }

  /** Resolved once per session and shared - every ported component needs
   * this for `tenants/{tenantId}/...` reads, so it's cached here rather
   * than making each component re-resolve it. */
  getTenantId (): Observable<string> {
    if ( !this.tenantId$ ) {
      this.tenantId$ = this.getUserId().pipe(
        switchMap( ( uid ) => ( uid ? this.resolveTenantId( uid ) : of( '' ) ) ),
        tap( ( tenantId ) => { this.cachedTenantId = tenantId || null; } ),
        shareReplay( { bufferSize: 1, refCount: false } ),
      );
    }
    return this.tenantId$;
  }

  /**
   * Sync counterpart to getTenantId() for the tenantInterceptor, which
   * can't await an Observable per-request. Populated as a side effect of
   * getTenantId() - falls back to the auth uid (the pre-resolution
   * default every caller already treats as the tenant id) until the
   * first Firestore resolution lands.
   */
  getCurrentTenantIdSync (): string | null {
    return this.cachedTenantId || this.auth.currentUser?.uid || null;
  }

  getCurrentUserEmailSync (): string | null {
    const email = String( this.auth.currentUser?.email || '' ).trim().toLowerCase();
    return email || null;
  }

  isLoggedIn (): Observable<boolean> {
    return new Observable( ( subscriber ) => {
      const unsubscribe = onAuthStateChanged( this.auth, ( user ) => subscriber.next( !!user ) );
      return unsubscribe;
    } );
  }

  getCurrentUserIdSync (): string {
    return this.auth.currentUser?.uid || '';
  }

  /**
   * Leaves the app entirely for TODD's hosted login
   * (todd.taliferro.tech/login?client=outreach-web&state=...), the same
   * page every TODD client signs in through. `state` is a random value
   * stashed alongside `returnUrl` in sessionStorage before leaving, and
   * checked again in AuthCallbackComponent when the page sends the user
   * back - a CSRF guard against a forged callback.
   */
  signIn ( returnUrl?: string ): void {
    const state = crypto.randomUUID();
    sessionStorage.setItem( this.pendingLoginStorageKey, JSON.stringify( { state, returnUrl } ) );
    const client = this.isLocalDevelopmentHost() ? 'outreach-web-local' : 'outreach-web';
    this.navigateToHostedLogin( hostedLoginUrl(client, state) );
  }

  /** Split out from signIn() so tests can spy on the actual navigation -
   * `window.location.href`'s setter isn't a configurable property in real
   * browsers, so it can't be stubbed directly. */
  private navigateToHostedLogin ( url: string ): void {
    window.location.href = url;
  }

  private isLocalDevelopmentHost (): boolean {
    return window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  }

  /**
   * Reads back what signIn() stashed before leaving, verifies the state
   * value matches what the hosted login page is handing back, and clears
   * it either way so a stale/reused entry can't validate a later attempt.
   */
  consumePendingLogin ( state: string | null ): { returnUrl?: string } | null {
    const raw = sessionStorage.getItem( this.pendingLoginStorageKey );
    sessionStorage.removeItem( this.pendingLoginStorageKey );
    if ( !raw ) return null;

    try {
      const pending = JSON.parse( raw ) as { state: string; returnUrl?: string };
      if ( !state || pending.state !== state ) return null;
      return { returnUrl: pending.returnUrl };
    } catch {
      return null;
    }
  }

  /** Redeems the custom token AuthCallbackComponent received from the hosted login page. */
  async signInWithCustomToken ( token: string ): Promise<User> {
    const result = await signInWithCustomToken( this.auth, token );
    return result.user;
  }

  async signOut (): Promise<void> {
    await signOut( this.auth );
  }

  /**
   * Same rule as `users.service.ts`'s `getTenantLoggedInContactInfo` /
   * Network client's `AuthService.refreshTenantId` - not a guess.
   */
  async resolveTenantId ( uid: string ): Promise<string> {
    const { tenantId } = await workspaceIdWithFallback(
      uid,
      async () => {
        const snap = await getDoc( doc( getFirestore(), 'users', uid ) );
        return String( ( snap.data() as any )?.companyId || '' ).trim();
      },
      async () => this.auth.currentUser?.getIdToken(),
      environment.backendURL,
    );
    return tenantId;
  }
}
