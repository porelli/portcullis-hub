import '@testing-library/jest-dom/vitest';
import 'vitest-axe/extend-expect';

// Type augmentation for jest-dom matchers
declare global {
  namespace Vi {
    interface JestAssertion<T = any> {
      toBeInTheDocument(): T;
      toBeDisabled(): T;
    }
  }
}


