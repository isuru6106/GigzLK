import type { MetadataRoute } from 'next';
import { publicOrigin } from '../lib/public-site';
export default function robots(): MetadataRoute.Robots {
  // Public pages stay crawlable to read noindex. Not access control.
  return { rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/worker', '/publisher', '/services', '/login'] }, ...(publicOrigin ? { sitemap: publicOrigin + '/sitemap.xml' } : {}) };
}
