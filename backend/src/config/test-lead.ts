import { envOptionalString, envString } from './env.js';

/** The test lead submitted to dealership forms. Override with LEAD_* env vars. */
export interface TestLead {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  /** Used only when the dealer's own ZIP code cannot be discovered. */
  fallbackZip?: string;
  comments: string;
}

export const testLead: TestLead = {
  firstName: envString('LEAD_FIRST_NAME', 'Test'),
  lastName: envString('LEAD_LAST_NAME', 'Lead'),
  email: envString('LEAD_EMAIL', 'test@gmail.com'),
  phone: envString('LEAD_PHONE', '847-654-3210'),
  fallbackZip: envOptionalString('LEAD_FALLBACK_ZIP'),
  comments: envString(
    'LEAD_COMMENTS',
    'Hello, I am interested in this vehicle. Please confirm availability. (Automated test inquiry)',
  ),
};
