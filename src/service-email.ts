/** The made-up addresses of service accounts (service-accounts.ts): .invalid is reserved, and never delivered. */
export const SERVICE_DOMAIN = 'service.statzy.invalid';

/** Whether an address is a service account's: never mailed, invited, signed in with or provisioned. */
export const isServiceEmail = (email: string) => email.trim().toLowerCase().endsWith(`@${SERVICE_DOMAIN}`);
