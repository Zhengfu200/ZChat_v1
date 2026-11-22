const { randomBytes } = require('node:crypto');

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const frontendOrigin = process.env.ZCHAT_FRONTEND_ORIGIN;
const configuredSecret = process.env.ZCHAT_JWT_SECRET;

if (process.env.NODE_ENV === 'production' && (!configuredSecret || configuredSecret.length < 32)) {
  throw new Error('Set ZCHAT_JWT_SECRET to a secret of at least 32 characters');
}

const jwtSecret = configuredSecret || randomBytes(32).toString('hex');

module.exports = { port, host, frontendOrigin, jwtSecret };
