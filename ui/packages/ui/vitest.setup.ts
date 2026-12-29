import '@testing-library/jest-dom/vitest';
import 'vitest-axe/extend-expect';
import { afterEach } from 'vitest';
import { toast } from 'sonner';

// Sonner 2 keeps toasts in a module-wide store and replays the active ones
// to every new <Toaster>: without this, one test's toast shows up in the
// next test's render. dismiss() marks them all dismissed synchronously.
afterEach(() => {
  toast.dismiss();
});

// A lost session is final for the page (the API client rejects every later
// call): each test is a fresh page. Imported here, after the Request below
// is in place (the client takes it when it is created).
afterEach(async () => {
  const { resetSessionStateForTests } = await import('@portcullis/api');
  resetSessionStateForTests();
});

// jsdom has no Request of its own, and Node's refuses relative URLs. The API
// client (openapi-fetch) takes globalThis.Request when it is created, so this
// must be in place before any test imports it: resolve relative URLs against
// location, as a browser does.
const NodeRequest = globalThis.Request;
class BrowserRequest extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === 'string' ? new URL(input, location.href).href : input, init);
  }
}
globalThis.Request = BrowserRequest;

// Type augmentation for jest-dom matchers
declare global {
  namespace Vi {
    interface JestAssertion<T = any> {
      toBeInTheDocument(): T;
      toBeDisabled(): T;
    }
  }
}


