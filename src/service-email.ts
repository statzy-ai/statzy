/** The made-up addresses of service accounts (service-accounts.ts): .invalid is reserved, and never delivered. */
export const SERVICE_DOMAIN = 'service.statzy.invalid';

/** The made-up addresses left in the place of an erased person's (erase.ts). */
export const ERASED_DOMAIN = 'erased.statzy.invalid';

const ends = (email: string, domain: string) => email.trim().toLowerCase().endsWith(`@${domain}`);

/** Whether an address is a service account's: never mailed, invited, signed in with or provisioned. */
export const isServiceEmail = (email: string) => ends(email, SERVICE_DOMAIN);

/** Whether an address is one the platform made up: nobody reads it, and nobody may have it. */
export const isMadeUpEmail = (email: string) => isServiceEmail(email) || ends(email, ERASED_DOMAIN);
