import { randomCode } from './crypto';
const yr = () => new Date().getFullYear();
export const quoteNumber = () => `QT-${yr()}-${randomCode(6)}`;
export const policyNumber = () => `POL-${yr()}-${randomCode(8)}`;
export const claimNumber = () => `CLM-${yr()}-${randomCode(7)}`;
