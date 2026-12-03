/**
 * Synthetic demo data. NO real people, IDs or financial data — every name, ID and amount is invented.
 * Usage: npm run db:seed            (no-op if data exists)
 *        npm run db:seed -- --reset (truncate & reseed; dev only)
 */
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db, pool } from './client';
import { runMigrations } from './migrate';
import * as s from './schema';
import { encryptField, sha256 } from '../lib/crypto';
import { storage } from '../integrations/storage';
import { env } from '../config/env';
import { ensureRedis, invalidate, redis } from '../lib/redis';

export const DEMO_PASSWORD = 'Demo@12345';
const day = (offset: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
const at = (offset: number, hour = 10) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); d.setUTCHours(hour, 0, 0, 0); return d; };
const addMonths = (iso: string, m: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + m); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
let seq = 1000;
const num = (p: string) => `${p}-${new Date().getFullYear()}-${String(++seq).padStart(6, '0')}`;

function pdf(title: string) {
  return Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]/Contents 4 0 R/Resources<</Font<</F1<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>>>endobj\n4 0 obj<</Length ${title.length + 40}>>stream\nBT /F1 14 Tf 20 70 Td (SYNTHETIC: ${title}) Tj ET\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`);
}

export async function seed(reset = false) {
  await runMigrations();
  const existing = await db.select({ id: s.users.id }).from(s.users).limit(1);
  if (existing.length && !reset) { console.log('ℹ seed skipped — data already present (use --reset)'); return; }
  if (reset) {
    if (env.NODE_ENV === 'production') throw new Error('Refusing to reset in production');
    // stale cached products/dashboards would reference truncated IDs
    if (await ensureRedis()) { await Promise.all(['products:*', 'dash:*', 'analytics:*'].map(invalidate)); }
    await db.execute(sql`TRUNCATE users, refresh_tokens, insured_parties, products, coverages, quotes, policies, endorsements, claims, claim_events, claim_decisions, appeals, documents, payments, idempotency_records, webhook_events, notifications, audit_logs, failed_jobs RESTART IDENTITY CASCADE`);
  }
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const mk = (email: string, name: string, role: (typeof s.roleEnum.enumValues)[number]) => ({ email, name, role, passwordHash: hash });
  const u = await db.insert(s.users).values([
    mk('admin@insurecore.test', 'Meera Kapoor', 'ADMIN'),
    mk('agent@insurecore.test', 'Arjun Malhotra', 'AGENT'),
    mk('agent2@insurecore.test', 'Sneha Pillai', 'AGENT'),
    mk('underwriter@insurecore.test', 'Vikram Rao', 'UNDERWRITER'),
    mk('claims@insurecore.test', 'Kavya Nair', 'CLAIMS_OFFICER'),
    mk('claims2@insurecore.test', 'Rahul Verma', 'CLAIMS_OFFICER'),
    mk('finance@insurecore.test', 'Neha Joshi', 'FINANCE_OFFICER'),
    mk('policyholder@insurecore.test', 'Rohan Mehta', 'POLICYHOLDER'),
    mk('policyholder2@insurecore.test', 'Ananya Iyer', 'POLICYHOLDER'),
  ]).returning();
  const U = Object.fromEntries(u.map((x) => [x.email.split('@')[0], x]));

  // ---------- products ----------
  const productDefs = [
    { code: 'MOTOR-COMP', name: 'Motor Comprehensive', category: 'MOTOR' as const, description: 'Comprehensive private-car cover for own damage, theft and third-party liability with cashless garage network.', basePremium: '4500.00', minSumInsured: '100000.00', maxSumInsured: '2500000.00', deductible: '2500.00', termMonths: 12,
      exclusions: ['Driving without a valid licence', 'Driving under the influence', 'Mechanical or electrical breakdown', 'Wear and tear / depreciation', 'Use for racing or commercial hire'],
      covs: [['OWN_DAMAGE', 'Own Damage', 'Accidental damage to the insured vehicle', '100', '0', false], ['THIRD_PARTY', 'Third-Party Liability', 'Legal liability for third-party injury or property damage', '100', '0', false], ['THEFT', 'Theft', 'Total loss due to theft of vehicle', '100', '5', true], ['ROADSIDE', 'Roadside Assistance', 'Towing and on-road support', '2', '1.5', true]] },
    { code: 'HEALTH-SHIELD', name: 'Health Shield Family Floater', category: 'HEALTH' as const, description: 'Hospitalisation cover with day-care procedures and optional critical-illness benefit. 30-day waiting period for illness claims.', basePremium: '8000.00', minSumInsured: '300000.00', maxSumInsured: '2000000.00', deductible: '5000.00', termMonths: 12,
      exclusions: ['Pre-existing conditions for the first 24 months', 'Cosmetic or aesthetic treatment', 'Self-inflicted injury', 'Experimental treatment', 'Illness claims within 30 days of start (waiting period)'],
      covs: [['HOSPITALISATION', 'In-patient Hospitalisation', 'Room, nursing, surgery and ICU charges', '100', '0', false], ['DAY_CARE', 'Day-care Procedures', 'Procedures not requiring 24h admission', '25', '3', false], ['CRITICAL_ILLNESS', 'Critical Illness', 'Lump sum on diagnosis of listed illnesses (90-day wait)', '50', '12', true]] },
    { code: 'HOME-SECURE', name: 'Home Secure', category: 'HOME' as const, description: 'Building and contents protection against fire, burglary, flood and natural perils.', basePremium: '3000.00', minSumInsured: '500000.00', maxSumInsured: '10000000.00', deductible: '10000.00', termMonths: 12,
      exclusions: ['War and nuclear perils', 'Gradual deterioration', 'Unoccupied property > 60 days', 'Precious stones and cash beyond limits'],
      covs: [['FIRE', 'Fire & Allied Perils', 'Fire, lightning, explosion', '100', '0', false], ['BURGLARY', 'Burglary & Theft', 'Theft following forcible entry', '30', '4', false], ['FLOOD', 'Flood & Storm', 'Inundation, storm, cyclone', '100', '8', true]] },
    { code: 'TRAVEL-GUARD', name: 'Travel Guard International', category: 'TRAVEL' as const, description: 'Single-trip overseas travel cover for medical emergencies, baggage and trip cancellation.', basePremium: '900.00', minSumInsured: '50000.00', maxSumInsured: '1000000.00', deductible: '1000.00', termMonths: 1,
      exclusions: ['Travel against medical advice', 'Adventure sports (unless add-on)', 'Pre-existing conditions', 'Losses from unattended baggage'],
      covs: [['MEDICAL_EMERGENCY', 'Medical Emergency', 'Emergency hospitalisation abroad', '100', '0', false], ['BAGGAGE_LOSS', 'Baggage Loss', 'Checked-in baggage lost by carrier', '10', '2', false], ['TRIP_CANCELLATION', 'Trip Cancellation', 'Non-refundable costs on covered cancellation', '20', '6', true]] },
    { code: 'TERM-LIFE', name: 'Term Life Secure', category: 'LIFE' as const, description: 'Pure protection term-life cover with accidental-death rider.', basePremium: '6000.00', minSumInsured: '1000000.00', maxSumInsured: '20000000.00', deductible: '0.00', termMonths: 12,
      exclusions: ['Suicide within 12 months of inception', 'Death due to participation in criminal acts', 'Undisclosed material facts'],
      covs: [['DEATH_BENEFIT', 'Death Benefit', 'Sum assured payable on death', '100', '0', false], ['ACCIDENTAL_DEATH', 'Accidental Death Rider', 'Additional benefit on accidental death', '100', '10', true]] },
  ];
  const P: Record<string, typeof s.products.$inferSelect> = {};
  for (const d of productDefs) {
    const { covs, ...p } = d;
    const [row] = await db.insert(s.products).values({ ...p, claimCategories: covs.map((c) => c[0] as string) }).returning();
    await db.insert(s.coverages).values(covs.map(([code, name, description, limitPct, premiumLoadingPct, isOptional]) => ({
      productId: row.id, code: code as string, name: name as string, description: description as string, limitPct: limitPct as string, premiumLoadingPct: premiumLoadingPct as string, isOptional: isOptional as boolean,
    })));
    P[p.category] = row;
  }

  // ---------- insured parties ----------
  const people = [
    { name: 'Rohan Mehta', email: 'rohan.mehta@example.test', phone: '9800000001', dob: '1990-04-12', user: U.policyholder.id, agent: U.agent.id, addr: '14 Lake View Road, Pune 411001' },
    { name: 'Ananya Iyer', email: 'ananya.iyer@example.test', phone: '9800000002', dob: '1985-09-30', user: U.policyholder2.id, agent: U.agent.id, addr: '7 Residency Lane, Bengaluru 560025' },
    { name: 'Karan Singh', email: 'karan.singh@example.test', phone: '9800000003', dob: '1978-01-22', user: null, agent: U.agent.id, addr: '22 Civil Lines, Jaipur 302006' },
    { name: 'Priya Desai', email: 'priya.desai@example.test', phone: '9800000004', dob: '1962-07-08', user: null, agent: U.agent.id, addr: '9 Marine Drive, Mumbai 400020' },
    { name: 'Aditya Kulkarni', email: 'aditya.k@example.test', phone: '9800000005', dob: '1999-11-02', user: null, agent: U.agent2.id, addr: '3 FC Road, Pune 411004' },
    { name: 'Farah Khan', email: 'farah.khan@example.test', phone: '9800000006', dob: '1988-03-17', user: null, agent: U.agent2.id, addr: '41 Banjara Hills, Hyderabad 500034' },
    { name: 'Siddharth Bose', email: 'sid.bose@example.test', phone: '9800000007', dob: '1972-12-05', user: null, agent: U.agent2.id, addr: '18 Park Street, Kolkata 700016' },
    { name: 'Test Failkyc', email: 'fail.kyc@example.test', phone: '9800000008', dob: '1995-06-01', user: null, agent: U.agent.id, addr: '1 Sandbox Street, Delhi 110001', kycFail: true },
  ];
  const I: (typeof s.insuredParties.$inferSelect)[] = [];
  for (const [i, p] of people.entries()) {
    const nid = p.kycFail ? '123456780000' : `5${String(10000000000 + i * 7919).slice(-11)}`;
    const [row] = await db.insert(s.insuredParties).values({
      userId: p.user, agentId: p.agent, fullName: p.name, email: p.email, phone: p.phone, dateOfBirth: p.dob, address: p.addr,
      nationalIdEncrypted: encryptField(nid), nationalIdLast4: nid.slice(-4), kycStatus: p.kycFail ? 'FAILED' : 'VERIFIED', kycReference: `KYC-MOCK-SEED${i}`,
    }).returning();
    I.push(row);
  }

  // ---------- quotes & policies ----------
  const breakdown = (gross: string) => {
    const net = (Number(gross) / 1.18).toFixed(2);
    return { rule_version: '2026.1', base_premium: net, coverage_loading: '0.00', risk_loading: '0.00', discount: '0.00', net_premium: net, tax: (Number(gross) - Number(net)).toFixed(2), gross_premium: gross, factors: { seeded: 'true' }, referral_flags: [] as string[] };
  };
  type PolicySpec = { who: number; cat: keyof typeof P; si: string; prem: string; codes: string[]; start: number; agentUser: string; risk: Record<string, unknown> };
  const specs: PolicySpec[] = [
    { who: 0, cat: 'MOTOR', si: '600000.00', prem: '16254.50', codes: ['OWN_DAMAGE', 'THIRD_PARTY', 'THEFT'], start: -200, agentUser: U.agent.id, risk: { claimsLast3Years: 0, vehicleAge: 3 } },
    { who: 0, cat: 'HEALTH', si: '500000.00', prem: '11328.00', codes: ['HOSPITALISATION', 'DAY_CARE'], start: -150, agentUser: U.agent.id, risk: { claimsLast3Years: 0, smoker: false } },
    { who: 1, cat: 'HOME', si: '4000000.00', prem: '9145.60', codes: ['FIRE', 'BURGLARY', 'FLOOD'], start: -300, agentUser: U.agent.id, risk: { claimsLast3Years: 1, propertyAge: 12 } },
    { who: 1, cat: 'TRAVEL', si: '300000.00', prem: '2271.50', codes: ['MEDICAL_EMERGENCY', 'BAGGAGE_LOSS'], start: -20, agentUser: U.agent.id, risk: { claimsLast3Years: 0, tripDays: 14 } },
    { who: 2, cat: 'MOTOR', si: '900000.00', prem: '24780.00', codes: ['OWN_DAMAGE', 'THIRD_PARTY'], start: -350, agentUser: U.agent.id, risk: { claimsLast3Years: 1, vehicleAge: 8 } },
    { who: 3, cat: 'HEALTH', si: '1000000.00', prem: '27612.00', codes: ['HOSPITALISATION', 'DAY_CARE', 'CRITICAL_ILLNESS'], start: -240, agentUser: U.agent.id, risk: { claimsLast3Years: 0, smoker: false } },
    { who: 4, cat: 'MOTOR', si: '350000.00', prem: '11977.00', codes: ['OWN_DAMAGE', 'THIRD_PARTY', 'ROADSIDE'], start: -120, agentUser: U.agent2.id, risk: { claimsLast3Years: 0, vehicleAge: 1 } },
    { who: 5, cat: 'HOME', si: '2500000.00', prem: '6608.00', codes: ['FIRE', 'BURGLARY'], start: -90, agentUser: U.agent2.id, risk: { claimsLast3Years: 0, propertyAge: 5 } },
    { who: 6, cat: 'LIFE', si: '5000000.00', prem: '17700.00', codes: ['DEATH_BENEFIT'], start: -60, agentUser: U.agent2.id, risk: { claimsLast3Years: 0, smoker: false } },
    { who: 2, cat: 'HEALTH', si: '300000.00', prem: '9440.00', codes: ['HOSPITALISATION', 'DAY_CARE'], start: -420, agentUser: U.agent.id, risk: { claimsLast3Years: 0 } }, // expired
  ];
  const POL: (typeof s.policies.$inferSelect)[] = [];
  for (const sp of specs) {
    const product = P[sp.cat];
    const eff = day(sp.start);
    const [q] = await db.insert(s.quotes).values({
      quoteNumber: num('QT'), productId: product.id, insuredPartyId: I[sp.who].id, createdById: sp.agentUser, sumInsured: sp.si, coverageCodes: sp.codes, riskFactors: sp.risk,
      premium: sp.prem, premiumBreakdown: breakdown(sp.prem), ruleVersion: '2026.1', status: 'CONVERTED', underwriterId: U.underwriter.id,
      underwriterNotes: 'Standard risk. Approved.', decidedAt: at(sp.start - 2), validUntil: at(sp.start + 28), createdAt: at(sp.start - 4),
    }).returning();
    const exp = addMonths(eff, product.termMonths);
    const [p] = await db.insert(s.policies).values({
      policyNumber: num('POL'), quoteId: q.id, productId: product.id, insuredPartyId: I[sp.who].id, agentId: sp.agentUser, sumInsured: sp.si, premium: sp.prem,
      deductible: product.deductible, coverageCodes: sp.codes, riskFactors: sp.risk, effectiveDate: eff, expiryDate: exp, status: exp < day(0) ? 'EXPIRED' : 'ACTIVE', createdAt: at(sp.start - 1),
    }).returning();
    await db.insert(s.payments).values({ type: 'PREMIUM', policyId: p.id, amount: sp.prem, status: 'SUCCEEDED', provider: 'sandbox-pay', providerRef: `SBX-CHG-SEED${POL.length}`, idempotencyKey: `premium:${p.id}`, createdById: sp.agentUser, createdAt: at(sp.start - 1) });
    POL.push(p);
  }

  // open quotes for the underwriting queue
  const openQuotes = [
    { who: 0, cat: 'HOME' as const, si: '3000000.00', prem: '8360.30', codes: ['FIRE', 'BURGLARY'], status: 'PENDING_REVIEW' as const, flags: [] as string[], risk: { claimsLast3Years: 0, propertyAge: 8 } },
    { who: 3, cat: 'LIFE' as const, si: '15000000.00', prem: '128502.00', codes: ['DEATH_BENEFIT', 'ACCIDENTAL_DEATH'], status: 'PENDING_REVIEW' as const, flags: ['HIGH_SUM_INSURED', 'SENIOR_APPLICANT'], risk: { claimsLast3Years: 0, smoker: true } },
    { who: 4, cat: 'TRAVEL' as const, si: '200000.00', prem: '1946.80', codes: ['MEDICAL_EMERGENCY', 'BAGGAGE_LOSS'], status: 'PENDING_REVIEW' as const, flags: [], risk: { claimsLast3Years: 0, tripDays: 10 } },
    { who: 1, cat: 'MOTOR' as const, si: '750000.00', prem: '19293.70', codes: ['OWN_DAMAGE', 'THIRD_PARTY', 'THEFT'], status: 'APPROVED' as const, flags: [], risk: { claimsLast3Years: 0, vehicleAge: 2 } },
    { who: 6, cat: 'MOTOR' as const, si: '2400000.00', prem: '78110.40', codes: ['OWN_DAMAGE', 'THIRD_PARTY'], status: 'REJECTED' as const, flags: ['HIGH_SUM_INSURED', 'ADVERSE_CLAIMS_HISTORY', 'OLD_VEHICLE'], risk: { claimsLast3Years: 4, vehicleAge: 14 } },
  ];
  for (const [i, oq] of openQuotes.entries()) {
    await db.insert(s.quotes).values({
      quoteNumber: num('QT'), productId: P[oq.cat].id, insuredPartyId: I[oq.who].id, createdById: I[oq.who].userId && i === 3 ? I[oq.who].userId! : (I[oq.who].agentId ?? U.agent.id),
      sumInsured: oq.si, coverageCodes: oq.codes, riskFactors: oq.risk, premium: oq.prem, premiumBreakdown: { ...breakdown(oq.prem), referral_flags: oq.flags },
      ruleVersion: '2026.1', status: oq.status, underwriterId: oq.status === 'PENDING_REVIEW' ? null : U.underwriter.id,
      underwriterNotes: oq.status === 'APPROVED' ? 'Clean driving record; approved at standard rates.' : oq.status === 'REJECTED' ? 'Declined: vehicle age and adverse claims history exceed appetite.' : null,
      decidedAt: oq.status === 'PENDING_REVIEW' ? null : at(-1), validUntil: at(25), createdAt: at(-3 - i),
    });
  }

  // ---------- claims across the whole lifecycle ----------
  type CS = typeof s.claimStatusEnum.enumValues[number];
  const claimSpecs: { pol: number; cat: string; inc: number; amt: string; status: CS; desc: string; approved?: string; sub?: number }[] = [
    { pol: 0, cat: 'OWN_DAMAGE', inc: -150, amt: '48000.00', status: 'SETTLED', desc: 'Rear-end collision at a traffic signal; bumper, boot lid and tail lamps damaged.', approved: '45000.00' },
    { pol: 4, cat: 'OWN_DAMAGE', inc: -170, amt: '92000.00', status: 'SETTLED', desc: 'Vehicle skidded on wet road and hit divider; front suspension and bonnet damaged.', approved: '85000.00' },
    { pol: 2, cat: 'BURGLARY', inc: -140, amt: '210000.00', status: 'SETTLED', desc: 'Break-in while family was travelling; electronics and jewellery stolen, FIR filed.', approved: '180000.00' },
    { pol: 5, cat: 'HOSPITALISATION', inc: -120, amt: '135000.00', status: 'SETTLED', desc: 'Emergency appendectomy with 3-day hospital stay at network hospital.', approved: '128000.00' },
    { pol: 1, cat: 'HOSPITALISATION', inc: -95, amt: '64000.00', status: 'SETTLED', desc: 'Admitted for dengue fever treatment for four days including platelet transfusion.', approved: '61000.00' },
    { pol: 6, cat: 'OWN_DAMAGE', inc: -80, amt: '22000.00', status: 'REJECTED', desc: 'Scratches and dent on door noticed in parking lot; no third party identified.' },
    { pol: 2, cat: 'FLOOD', inc: -60, amt: '380000.00', status: 'APPROVED', desc: 'Ground floor inundated during heavy monsoon rain; flooring and furniture damaged.', approved: '350000.00' },
    { pol: 0, cat: 'THEFT', inc: -45, amt: '25000.00', status: 'REJECTED', desc: 'Alloy wheels stolen from vehicle parked outside residence overnight.' },
    { pol: 7, cat: 'FIRE', inc: -40, amt: '150000.00', status: 'SETTLEMENT_PENDING', desc: 'Short-circuit fire in kitchen damaged cabinets, appliances and ceiling.', approved: '140000.00' },
    { pol: 5, cat: 'DAY_CARE', inc: -30, amt: '42000.00', status: 'UNDER_REVIEW', desc: 'Cataract surgery performed as day-care procedure at empanelled eye hospital.' },
    { pol: 3, cat: 'BAGGAGE_LOSS', inc: -12, amt: '18000.00', status: 'SUBMITTED', desc: 'Checked-in suitcase not delivered by airline on arrival at Frankfurt; PIR obtained.' },
    { pol: 4, cat: 'THIRD_PARTY', inc: -10, amt: '75000.00', status: 'UNDER_REVIEW', desc: 'Insured vehicle hit a parked two-wheeler; owner raised damage claim with police report.' },
    { pol: 1, cat: 'DAY_CARE', inc: -8, amt: '28000.00', status: 'SUBMITTED', desc: 'Day-care chemotherapy cycle at oncology centre; bills and discharge summary attached.' },
    { pol: 6, cat: 'THIRD_PARTY', inc: -25, amt: '30000.00', status: 'APPEALED', desc: 'Minor collision with a delivery van while reversing in a residential society.' },
    { pol: 2, cat: 'FIRE', inc: -5, amt: '60000.00', status: 'SUBMITTED', desc: 'Electrical fire in study room damaged a laptop, books and furniture.' },
    { pol: 0, cat: 'OWN_DAMAGE', inc: -3, amt: '35000.00', status: 'APPROVED', desc: 'Side mirror and front door damaged by a reversing truck in a parking structure.', approved: '33000.00' },
  ];
  const officer = U.claims; const officer2 = U.claims2;
  for (const [i, c] of claimSpecs.entries()) {
    const pol = POL[c.pol]; const party = I[specs[c.pol].who];
    const submitter = party.userId ?? pol.agentId!;
    const sub = at(c.inc + 2, 9);
    const decided = at(c.inc + 6, 15);
    const isApproved = ['APPROVED', 'SETTLEMENT_PENDING', 'SETTLED'].includes(c.status);
    const ded = Number(pol.deductible);
    const payable = c.approved ? (Number(c.approved) - ded).toFixed(2) : null;
    const [row] = await db.insert(s.claims).values({
      claimNumber: num('CLM'), policyId: pol.id, submittedById: submitter, assignedOfficerId: c.status === 'SUBMITTED' ? null : (c.status === 'APPEALED' ? officer.id : (i % 3 === 0 ? officer2.id : officer.id)),
      category: c.cat, incidentDate: day(c.inc), description: c.desc, claimedAmount: c.amt, status: c.status,
      approvedAmount: isApproved ? c.approved : null, deductibleApplied: isApproved ? pol.deductible : null, payableAmount: isApproved ? payable : null,
      decisionReason: isApproved ? 'Loss verified against evidence; within coverage.' : ['REJECTED', 'APPEALED'].includes(c.status) ? (c.cat === 'THEFT' ? 'Theft of accessories without forcible entry is excluded; coverage applies to total vehicle theft only.' : 'Damage not attributable to an insured event; no supporting evidence of accident.') : null,
      assessmentNotes: ['SUBMITTED'].includes(c.status) ? null : 'Surveyor report reviewed. Photos consistent with described incident.',
      dedupeKey: `${pol.id}|${day(c.inc)}|${c.cat}|${c.amt}`, submittedAt: sub,
      decidedAt: ['SUBMITTED', 'UNDER_REVIEW'].includes(c.status) ? null : decided,
      settledAt: c.status === 'SETTLED' ? at(c.inc + 9, 12) : null,
    }).returning();
    const ev = (from: CS | null, to: CS, actor: string, note: string, when: Date) => db.insert(s.claimEvents).values({ claimId: row.id, fromStatus: from, toStatus: to, actorId: actor, note, createdAt: when });
    await ev(null, 'SUBMITTED', submitter, 'Claim submitted', sub);
    const key = `claims/${row.id}/${crypto.randomUUID()}.pdf`;
    const body = pdf(`${c.cat} evidence ${row.claimNumber}`);
    await storage.putObject(key, body, 'application/pdf');
    await db.insert(s.documents).values({ claimId: row.id, uploadedById: submitter, fileName: `${c.cat.toLowerCase()}-evidence.pdf`, mimeType: 'application/pdf', sizeBytes: body.length, storageKey: key, sha256: sha256(body), scanStatus: 'CLEAN', createdAt: sub });
    if (c.status === 'SUBMITTED') continue;
    await ev('SUBMITTED', 'UNDER_REVIEW', row.assignedOfficerId!, 'Review started; assigned to officer', at(c.inc + 3, 11));
    if (c.status === 'UNDER_REVIEW') continue;
    const decider = c.status === 'APPEALED' ? officer.id : row.assignedOfficerId!;
    if (isApproved) {
      await ev('UNDER_REVIEW', 'APPROVED', decider, row.decisionReason!, decided);
      await db.insert(s.claimDecisions).values({ claimId: row.id, decision: 'APPROVE', amount: payable, reason: row.decisionReason!, decidedById: decider, ruleVersion: '2026.1', createdAt: decided });
    } else {
      await ev('UNDER_REVIEW', 'REJECTED', decider, row.decisionReason!, decided);
      await db.insert(s.claimDecisions).values({ claimId: row.id, decision: 'REJECT', reason: row.decisionReason!, decidedById: decider, createdAt: decided });
    }
    if (c.status === 'APPEALED') {
      await db.insert(s.appeals).values({ claimId: row.id, reason: 'The van driver admitted fault at the scene; I have attached a signed statement and dash-cam stills.', submittedById: submitter, createdAt: at(c.inc + 8) });
      await ev('REJECTED', 'APPEALED', submitter, 'Appeal lodged', at(c.inc + 8));
    }
    if (c.status === 'SETTLEMENT_PENDING' || c.status === 'SETTLED') {
      const done = c.status === 'SETTLED';
      await db.insert(s.payments).values({ type: 'CLAIM_SETTLEMENT', claimId: row.id, policyId: pol.id, amount: payable!, status: done ? 'SUCCEEDED' : 'PROCESSING', provider: 'sandbox-pay', providerRef: `SBX-PO-SEED${i}`, idempotencyKey: `payout:${row.id}`, createdById: U.finance.id, createdAt: at(c.inc + 8) });
      await ev('APPROVED', 'SETTLEMENT_PENDING', U.finance.id, 'Settlement initiated', at(c.inc + 8));
      if (done) await ev('SETTLEMENT_PENDING', 'SETTLED', U.finance.id, `Payout confirmed (SBX-PO-SEED${i})`, at(c.inc + 9, 12));
    }
  }

  await db.insert(s.auditLogs).values([
    { actorId: U.admin.id, actorRole: 'ADMIN', action: 'SYSTEM_SEEDED', entityType: 'System', metadata: { note: 'Synthetic demo data loaded' } },
  ]);
  console.log(`✔ seeded ${u.length} users, ${productDefs.length} products, ${POL.length} policies, ${claimSpecs.length} claims. Demo password: ${DEMO_PASSWORD}`);
}

if (require.main === module) {
  seed(process.argv.includes('--reset')).then(() => { redis.disconnect(); return pool.end(); }).catch((e) => { console.error(e); process.exit(1); });
}
