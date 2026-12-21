import '@testing-library/jest-dom/vitest';
import 'vitest-axe/extend-expect';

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


