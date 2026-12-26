export const SESSION_COOKIE = '__session';
/** Set by each portal's proxy, so a server component knows which page asked (for `returnTo`). */
export const PATHNAME_HEADER = 'x-portal-pathname';
/**
 * The cookie that remembers the sidebar's state, read by the server so the first paint is right.
 * It lives here, in a plain module, because a server component that imports a value from a
 * 'use client' module gets a client reference, not the value: the lookup then always misses.
 */
export const SIDEBAR_COOKIE = 'ark_sidebar';
