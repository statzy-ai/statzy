/**
 * Limits and choices the server enforces and the web app offers, written
 * once: the web app shows exactly what the server accepts, and a change on
 * one side cannot leave the other behind.
 */

/** Longest name of a person, organization, team or area. */
export const MAX_NAME_LENGTH = 120;

/** Characters a password needs at least. */
export const MIN_PASSWORD_LENGTH = 10;

/** How long a sign-in halfway (the password was right) waits for its code, or for two-step sign-in to be set up. */
export const SIGN_IN_TICKET_MINUTES = 5;

/** Passkeys one person may have, and the length of the name each is shown with. */
export const MAX_PASSKEYS = 10;
export const PASSKEY_NAME_LENGTH = 60;

/** Networks (CIDR ranges) an organization may limit sign-in to. */
export const MAX_ALLOWED_NETWORKS = 100;

/** Entries of the activity log one CSV file holds at most, oldest first: past it, the file says there are more. */
export const AUDIT_EXPORT_MAX = 100_000;

/** Invitations one person may make or renew in an hour. */
export const INVITATIONS_PER_HOUR = 50;

/** Earlier investigations an analysis may build on at most. */
export const MAX_CROSSED = 5;

/** Days a personal token may last; 0: until it is revoked. */
export const TOKEN_EXPIRY_DAYS = [30, 90, 365, 0] as const;

/** A dataset's name: lowercase letters, digits and underscores, starting with a letter. */
export const DATASET_NAME = /^[a-z][a-z0-9_]{0,62}$/;

/** The last day of the month a monthly delivery or question may go on: every month has it. */
export const MAX_MONTH_DAY = 28;

/** Scheduled questions: how many per person and per team, the question's and its condition's length, the people it goes to. */
export const INVESTIGATION_LIMITS = { perPerson: 5, perTeam: 20, question: 2_000, condition: 500, recipients: 20 } as const;

/** The lengths a lead can choose to keep a dataset's results for, in seconds. */
export const CACHE_CHOICES = [0, 10, 30, 60, 300, 900, 3600, 21600, 86400] as const;
/** How long a dataset's results are kept when its lead has not chosen, in seconds. */
export const DEFAULT_CACHE_SECONDS = 300;
/** The same for a dataset that reads an application: dashboards with it stay live. */
export const APP_CACHE_SECONDS = 30;

/** How often an extract can run, in minutes, and how many days an appended one keeps. */
export const EXTRACT_EVERY = [15, 30, 60, 360, 1440] as const;
export const EXTRACT_KEEP = [7, 30, 90, 365] as const;
/** How far before its watermark an incremental extract reads again, in minutes (with key columns, to take late rows). */
export const EXTRACT_OVERLAP = [0, 60, 360, 1440, 4320] as const;

/** How often a table imported from an address is read from it again, in minutes. */
export const FILE_REFRESH_EVERY = [60, 360, 1440] as const;

/** The lengths an admin may choose to keep each kind of record, in days; null keeps them as long as the organization exists. */
export const RETENTION_CHOICES = {
  conversations: [30, 90, 180, 365, 730, null],
  query_log: [7, 30, 90, 180, 365],
  activity: [90, 365, 730, 1825, null],
} as const;

/** Hours a session may go unused when no organization of the person sets fewer: a week. */
export const SESSION_IDLE_HOURS = 168;
/** Hours a session may go unused: an hour, a working day, a day, three days, or a week. */
export const SESSION_IDLE_CHOICES = [1, 8, 24, 72, SESSION_IDLE_HOURS] as const;
/** Days a personal token may last at most; null: as long as its owner chooses, or until revoked. */
export const TOKEN_MAX_CHOICES = [30, 90, 365, null] as const;

/** A file for the assistant: at most this large; a picture smaller still, the most the model's API reads. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Longest message a person can send the assistant: the server refuses more, the box takes no more. */
export const MAX_MESSAGE_CHARS = 20_000;
/** The longest name a person can give a conversation. */
export const TITLE_MAX = 120;

/** Files attached to one message, and kept in one conversation, at most. */
export const MAX_FILES_PER_MESSAGE = 3;
export const MAX_FILES_PER_CONVERSATION = 12;
/** What a file for the assistant may be, as a file picker's filter: pictures, PDFs, Excel and CSV, web pages and text. */
export const ACCEPTED_FILES = '.xlsx,.csv,.tsv,.txt,.pdf,.html,.htm,image/png,image/jpeg,image/gif,image/webp';

/** Rows a dashboard data source may load. */
export const RENDER_ROW_LIMIT = 5_000;

/**
 * Rows a detail list reads at most (the most relevant first, as the dataset
 * orders them): read once, as its download is, and shown a page at a time.
 */
export const DRILL_ROW_LIMIT = 5_000;

/** What the author of a dashboard assumed, for someone to check before publishing: sentences at most. */
export const MAX_ASSUMPTIONS = 12;

/** What a template is good for, as its gallery card says it: characters at most. */
export const MAX_TEMPLATE_NOTE = 300;

/** Scripts (and fonts) a dashboard's frame asks for at most: the web app and the server's renderer refuse more. */
export const FRAME_MAX_FILES = 20;
