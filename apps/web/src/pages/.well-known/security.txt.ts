/**
 * /.well-known/security.txt (RFC 9116): where to report a security problem.
 *
 * Expires is required and should be less than a year ahead. It is set 180 days after the build,
 * so any deploy renews it; scripts/check-site.mjs fails the build if it is missing or in the past.
 */
import type { APIRoute } from 'astro';
import { site } from '../../site.config';

const DAYS_VALID = 180;

export const GET: APIRoute = () => {
  const expires = new Date(Date.now() + DAYS_VALID * 24 * 60 * 60 * 1000);
  expires.setUTCHours(0, 0, 0, 0);

  const lines = [
    `Contact: ${site.securityContact}`,
    `Expires: ${expires.toISOString()}`,
    `Preferred-Languages: ${site.language}`,
    `Canonical: ${site.origin}/.well-known/security.txt`,
  ];
  return new Response(`${lines.join('\n')}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
