/**
 * InsureCore — PostgreSQL schema (system of record), defined with Drizzle ORM.
 * Money columns are NUMERIC(14,2) and are read/written as strings to avoid float error.
 */
import { sql } from 'drizzle-orm';
import {
  pgTable, pgEnum, uuid, text, varchar, boolean, integer, timestamp, date, numeric, jsonb, index, uniqueIndex, unique,
} from 'drizzle-orm/pg-core';

export const roleEnum = pgEnum('role', ['POLICYHOLDER', 'AGENT', 'UNDERWRITER', 'CLAIMS_OFFICER', 'FINANCE_OFFICER', 'ADMIN']);
export const productCategoryEnum = pgEnum('product_category', ['MOTOR', 'HEALTH', 'HOME', 'TRAVEL', 'LIFE']);
export const quoteStatusEnum = pgEnum('quote_status', ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'CONVERTED', 'EXPIRED']);
export const policyStatusEnum = pgEnum('policy_status', ['ACTIVE', 'EXPIRED', 'CANCELLED']);
export const claimStatusEnum = pgEnum('claim_status', ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'APPEALED', 'SETTLEMENT_PENDING', 'SETTLED']);
export const appealStatusEnum = pgEnum('appeal_status', ['OPEN', 'UPHELD', 'DISMISSED']);
export const paymentTypeEnum = pgEnum('payment_type', ['PREMIUM', 'CLAIM_SETTLEMENT']);
export const paymentStatusEnum = pgEnum('payment_status', ['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED']);
export const kycStatusEnum = pgEnum('kyc_status', ['PENDING', 'VERIFIED', 'FAILED']);
export const scanStatusEnum = pgEnum('scan_status', ['PENDING', 'CLEAN', 'REJECTED']);

const money = (name: string) => numeric(name, { precision: 14, scale: 2 });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);

export const users = pgTable('users', {
  id: id(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  name: varchar('name', { length: 120 }).notNull(),
  passwordHash: text('password_hash').notNull(),
  role: roleEnum('role').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  tokenVersion: integer('token_version').notNull().default(0),
  lastLoginAt: ts('last_login_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index('users_role_idx').on(t.role)]);

export const refreshTokens = pgTable('refresh_tokens', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('refresh_tokens_user_idx').on(t.userId)]);

/** Insured customer. National ID is AES-256-GCM encrypted; only last4 is ever returned. */
export const insuredParties = pgTable('insured_parties', {
  id: id(),
  userId: uuid('user_id').unique().references(() => users.id),
  agentId: uuid('agent_id').references(() => users.id),
  fullName: varchar('full_name', { length: 120 }).notNull(),
  email: varchar('email', { length: 255 }).notNull(),
  phone: varchar('phone', { length: 20 }).notNull(),
  dateOfBirth: date('date_of_birth', { mode: 'string' }).notNull(),
  address: text('address').notNull(),
  nationalIdEncrypted: text('national_id_encrypted').notNull(),
  nationalIdLast4: varchar('national_id_last4', { length: 4 }).notNull(),
  kycStatus: kycStatusEnum('kyc_status').notNull().default('PENDING'),
  kycReference: varchar('kyc_reference', { length: 64 }),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('insured_parties_agent_idx').on(t.agentId)]);

export const products = pgTable('products', {
  id: id(),
  code: varchar('code', { length: 32 }).notNull().unique(),
  name: varchar('name', { length: 120 }).notNull(),
  category: productCategoryEnum('category').notNull(),
  description: text('description').notNull(),
  basePremium: money('base_premium').notNull(),
  minSumInsured: money('min_sum_insured').notNull(),
  maxSumInsured: money('max_sum_insured').notNull(),
  deductible: money('deductible').notNull(),
  termMonths: integer('term_months').notNull().default(12),
  exclusions: text('exclusions').array().notNull().default(sql`'{}'::text[]`),
  claimCategories: text('claim_categories').array().notNull().default(sql`'{}'::text[]`),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const coverages = pgTable('coverages', {
  id: id(),
  productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  code: varchar('code', { length: 32 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  description: text('description').notNull(),
  limitPct: numeric('limit_pct', { precision: 5, scale: 2 }).notNull(),
  premiumLoadingPct: numeric('premium_loading_pct', { precision: 5, scale: 2 }).notNull(),
  isOptional: boolean('is_optional').notNull().default(false),
}, (t) => [unique('coverages_product_code_uq').on(t.productId, t.code)]);

export const quotes = pgTable('quotes', {
  id: id(),
  quoteNumber: varchar('quote_number', { length: 32 }).notNull().unique(),
  productId: uuid('product_id').notNull().references(() => products.id),
  insuredPartyId: uuid('insured_party_id').notNull().references(() => insuredParties.id),
  createdById: uuid('created_by_id').notNull().references(() => users.id),
  sumInsured: money('sum_insured').notNull(),
  coverageCodes: text('coverage_codes').array().notNull(),
  riskFactors: jsonb('risk_factors').notNull(),
  premium: money('premium').notNull(),
  premiumBreakdown: jsonb('premium_breakdown').notNull(),
  ruleVersion: varchar('rule_version', { length: 16 }).notNull(),
  status: quoteStatusEnum('status').notNull().default('PENDING_REVIEW'),
  underwriterId: uuid('underwriter_id').references(() => users.id),
  underwriterNotes: text('underwriter_notes'),
  decidedAt: ts('decided_at'),
  validUntil: ts('valid_until').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  index('quotes_status_idx').on(t.status),
  index('quotes_insured_idx').on(t.insuredPartyId),
  index('quotes_creator_idx').on(t.createdById),
]);

export const policies = pgTable('policies', {
  id: id(),
  policyNumber: varchar('policy_number', { length: 32 }).notNull().unique(),
  quoteId: uuid('quote_id').unique().references(() => quotes.id),
  productId: uuid('product_id').notNull().references(() => products.id),
  insuredPartyId: uuid('insured_party_id').notNull().references(() => insuredParties.id),
  agentId: uuid('agent_id').references(() => users.id),
  sumInsured: money('sum_insured').notNull(),
  premium: money('premium').notNull(),
  deductible: money('deductible').notNull(),
  coverageCodes: text('coverage_codes').array().notNull(),
  riskFactors: jsonb('risk_factors').notNull(),
  effectiveDate: date('effective_date', { mode: 'string' }).notNull(),
  expiryDate: date('expiry_date', { mode: 'string' }).notNull(),
  status: policyStatusEnum('status').notNull().default('ACTIVE'),
  renewedFromId: uuid('renewed_from_id').unique(),
  version: integer('version').notNull().default(1),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  index('policies_status_idx').on(t.status),
  index('policies_insured_idx').on(t.insuredPartyId),
  index('policies_expiry_idx').on(t.expiryDate),
]);

export const endorsements = pgTable('endorsements', {
  id: id(),
  policyId: uuid('policy_id').notNull().references(() => policies.id, { onDelete: 'cascade' }),
  type: varchar('type', { length: 32 }).notNull(),
  description: text('description').notNull(),
  changes: jsonb('changes').notNull(),
  premiumDelta: money('premium_delta').notNull(),
  effectiveDate: date('effective_date', { mode: 'string' }).notNull(),
  createdById: uuid('created_by_id').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('endorsements_policy_idx').on(t.policyId)]);

export const claims = pgTable('claims', {
  id: id(),
  claimNumber: varchar('claim_number', { length: 32 }).notNull().unique(),
  policyId: uuid('policy_id').notNull().references(() => policies.id),
  submittedById: uuid('submitted_by_id').notNull().references(() => users.id),
  assignedOfficerId: uuid('assigned_officer_id').references(() => users.id),
  category: varchar('category', { length: 40 }).notNull(),
  incidentDate: date('incident_date', { mode: 'string' }).notNull(),
  description: text('description').notNull(),
  claimedAmount: money('claimed_amount').notNull(),
  approvedAmount: money('approved_amount'),
  deductibleApplied: money('deductible_applied'),
  payableAmount: money('payable_amount'),
  status: claimStatusEnum('status').notNull().default('SUBMITTED'),
  assessmentNotes: text('assessment_notes'),
  decisionReason: text('decision_reason'),
  /** policyId|incidentDate|category|amount — DB-level duplicate-claim guard */
  dedupeKey: varchar('dedupe_key', { length: 200 }).notNull().unique(),
  version: integer('version').notNull().default(1),
  submittedAt: ts('submitted_at').notNull().defaultNow(),
  decidedAt: ts('decided_at'),
  settledAt: ts('settled_at'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  index('claims_status_idx').on(t.status),
  index('claims_policy_idx').on(t.policyId),
  index('claims_submitted_idx').on(t.submittedAt),
]);

export const claimEvents = pgTable('claim_events', {
  id: id(),
  claimId: uuid('claim_id').notNull().references(() => claims.id, { onDelete: 'cascade' }),
  fromStatus: claimStatusEnum('from_status'),
  toStatus: claimStatusEnum('to_status').notNull(),
  actorId: uuid('actor_id').notNull().references(() => users.id),
  note: text('note'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('claim_events_claim_idx').on(t.claimId)]);

export const claimDecisions = pgTable('claim_decisions', {
  id: id(),
  claimId: uuid('claim_id').notNull().references(() => claims.id, { onDelete: 'cascade' }),
  decision: varchar('decision', { length: 24 }).notNull(),
  amount: money('amount'),
  reason: text('reason').notNull(),
  decidedById: uuid('decided_by_id').notNull().references(() => users.id),
  ruleVersion: varchar('rule_version', { length: 16 }),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('claim_decisions_claim_idx').on(t.claimId)]);

export const appeals = pgTable('appeals', {
  id: id(),
  claimId: uuid('claim_id').notNull().unique().references(() => claims.id, { onDelete: 'cascade' }),
  reason: text('reason').notNull(),
  status: appealStatusEnum('status').notNull().default('OPEN'),
  submittedById: uuid('submitted_by_id').notNull().references(() => users.id),
  resolvedById: uuid('resolved_by_id').references(() => users.id),
  resolution: text('resolution'),
  createdAt: ts('created_at').notNull().defaultNow(),
  resolvedAt: ts('resolved_at'),
});

export const documents = pgTable('documents', {
  id: id(),
  claimId: uuid('claim_id').notNull().references(() => claims.id, { onDelete: 'cascade' }),
  uploadedById: uuid('uploaded_by_id').notNull().references(() => users.id),
  fileName: varchar('file_name', { length: 255 }).notNull(),
  mimeType: varchar('mime_type', { length: 100 }).notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  storageKey: varchar('storage_key', { length: 255 }).notNull().unique(),
  sha256: varchar('sha256', { length: 64 }).notNull(),
  scanStatus: scanStatusEnum('scan_status').notNull().default('PENDING'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('documents_claim_idx').on(t.claimId)]);

export const payments = pgTable('payments', {
  id: id(),
  type: paymentTypeEnum('type').notNull(),
  /** at most one settlement payout per claim — DB-level duplicate payout guard */
  claimId: uuid('claim_id').unique().references(() => claims.id),
  policyId: uuid('policy_id').references(() => policies.id),
  amount: money('amount').notNull(),
  currency: varchar('currency', { length: 3 }).notNull().default('INR'),
  status: paymentStatusEnum('status').notNull().default('PENDING'),
  provider: varchar('provider', { length: 40 }).notNull(),
  providerRef: varchar('provider_ref', { length: 64 }).unique(),
  idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull().unique(),
  failureReason: text('failure_reason'),
  createdById: uuid('created_by_id').notNull().references(() => users.id),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index('payments_status_idx').on(t.status), index('payments_type_idx').on(t.type)]);

export const idempotencyRecords = pgTable('idempotency_records', {
  id: id(),
  key: varchar('key', { length: 128 }).notNull(),
  userId: uuid('user_id').notNull(),
  endpoint: varchar('endpoint', { length: 200 }).notNull(),
  requestHash: varchar('request_hash', { length: 64 }).notNull(),
  responseStatus: integer('response_status').notNull(),
  responseBody: jsonb('response_body').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('idempotency_key_user_uq').on(t.key, t.userId)]);

export const webhookEvents = pgTable('webhook_events', {
  id: id(),
  provider: varchar('provider', { length: 40 }).notNull(),
  eventId: varchar('event_id', { length: 100 }).notNull().unique(),
  type: varchar('type', { length: 60 }).notNull(),
  payload: jsonb('payload').notNull(),
  processedAt: ts('processed_at').notNull().defaultNow(),
});

export const notifications = pgTable('notifications', {
  id: id(),
  userId: uuid('user_id').references(() => users.id),
  channel: varchar('channel', { length: 8 }).notNull(),
  recipient: varchar('recipient', { length: 255 }).notNull(),
  subject: varchar('subject', { length: 200 }).notNull(),
  body: text('body').notNull(),
  status: varchar('status', { length: 12 }).notNull(),
  providerRef: varchar('provider_ref', { length: 64 }),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('notifications_user_idx').on(t.userId)]);

/** Append-only: UPDATE/DELETE blocked by trigger in migration 0001. */
export const auditLogs = pgTable('audit_logs', {
  id: id(),
  actorId: uuid('actor_id').references(() => users.id),
  actorRole: varchar('actor_role', { length: 20 }),
  action: varchar('action', { length: 60 }).notNull(),
  entityType: varchar('entity_type', { length: 40 }).notNull(),
  entityId: varchar('entity_id', { length: 64 }),
  metadata: jsonb('metadata'),
  ip: varchar('ip', { length: 64 }),
  requestId: varchar('request_id', { length: 64 }),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('audit_entity_idx').on(t.entityType, t.entityId),
  index('audit_created_idx').on(t.createdAt),
  index('audit_action_idx').on(t.action),
]);

export const failedJobs = pgTable('failed_jobs', {
  id: id(),
  queue: varchar('queue', { length: 40 }).notNull(),
  payload: jsonb('payload').notNull(),
  error: text('error').notNull(),
  attempts: integer('attempts').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  recoveredAt: ts('recovered_at'),
});
