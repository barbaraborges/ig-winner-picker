// Prints fresh values for .env. Run with: npm run secrets
import { randomBytes } from 'node:crypto';

console.log(`ENTRY_SECRET=${randomBytes(36).toString('base64url')}`);
console.log(`ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`);
console.log(`ADMIN_PASSWORD=${randomBytes(15).toString('base64url')}`);
