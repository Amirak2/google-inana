import compression from 'compression';
import type { Request } from 'express';

// Answers that are the same for every visitor. Personal answers (orders, sign-in, admin) are never
// compressed, so the size of a secret can never be guessed from the size of an answer.
const PUBLIC_API = /^\/api\/(products(\/[^/]+)?|collections|settings|gold-price|gold-history)$/;

export const mayCompress = (path: string) => !path.startsWith('/api/') || PUBLIC_API.test(path);

/** Sends text files (app, styles, pages, catalog) compressed; photos and fonts already are. */
export const compressResponses = () => compression({
  filter: (req, res) => mayCompress((req as Request).path) && compression.filter(req, res),
});
