const { IS_DEPLOYED, allowedOrigins } = require('../config/env');

const API_HEADER = 'x-requested-with';
const API_HEADER_VALUE = 'xmlhttprequest';

function normalizeOrigin(urlStr) {
  if (typeof urlStr !== 'string') return null;
  try {
    return new URL(urlStr.trim()).origin;
  } catch {
    return null;
  }
}

const normalizedAllowedOrigins = allowedOrigins
  .map((o) => normalizeOrigin(o))
  .filter(Boolean);

function originAllowed(originOrReferer) {
  const incomingOrigin = normalizeOrigin(originOrReferer);
  if (!incomingOrigin) return false;
  return normalizedAllowedOrigins.includes(incomingOrigin);
}

function isMutation(method) {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
}

/** Origin/Referer + custom header (blocks classic cross-site form CSRF). */
function verifyMutationOrigin(req, res, next) {
  if (!IS_DEPLOYED) return next();
  if (!isMutation(req.method)) return next();

  const xhr = (req.get('X-Requested-With') || '').toLowerCase();
  if (xhr !== API_HEADER_VALUE) {
    return res.status(403).json({ message: 'Invalid request' });
  }

  const origin = req.get('Origin');
  if (origin) {
    if (originAllowed(origin)) return next();
    return res.status(403).json({ message: 'Request origin not allowed' });
  }

  const referer = req.get('Referer');
  if (referer && originAllowed(referer)) return next();

  if (!origin && !referer) return next();

  return res.status(403).json({ message: 'Request origin not allowed' });
}

module.exports = { verifyMutationOrigin };
