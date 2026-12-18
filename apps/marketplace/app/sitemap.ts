import type { MetadataRoute } from 'next';
import { publicOrigin } from '../lib/public-site';
export default function sitemap(): MetadataRoute.Sitemap { return publicOrigin ? [{ url: publicOrigin + '/' }] : []; }
