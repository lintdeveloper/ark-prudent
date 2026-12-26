import type { PortalId } from './portals.js';

/**
 * Each portal its own session cookie. Browsers do not separate cookies by port, so on localhost one
 * shared name let a sign-in to one portal replace the session in the other two (and, with the shared
 * local secret, be read by them).
 */
export const sessionCookie = (portal: PortalId) => `ark_${portal}_session`;
/** Set by each portal's proxy, so a server component knows which page asked (for `returnTo`). */
export const PATHNAME_HEADER = 'x-portal-pathname';
/**
 * The cookie that remembers the sidebar's state, read by the server so the first paint is right.
 * It lives here, in a plain module, because a server component that imports a value from a
 * 'use client' module gets a client reference, not the value: the lookup then always misses.
 */
export const SIDEBAR_COOKIE = 'ark_sidebar';
