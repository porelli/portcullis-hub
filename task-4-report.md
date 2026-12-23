# Task 4: Overview Tab - Implementation Report

## Summary
Implemented the Overview tab with all 6 cards: instance facts with label editor, containers status, last operation, sign-in notes, and danger zone. All tests passing, parity lines ticked.

## Components Created

1. **overview/card.tsx** - Simple Card wrapper component for consistent styling
2. **overview/overview-tab.tsx** - Main Overview tab container with responsive CSS grid layout
3. **overview/instance-card.tsx** - Label editor and facts list (app, instance id, compose project, runs on, users/admins groups, Keycloak clients, setup choices)
4. **overview/containers-card.tsx** - Container status display with refresh button
5. **overview/last-op-card.tsx** - Last operation and newest backup display
6. **overview/signin-notes.tsx** - Sign-in notes with HTML sanitization (SafeHtml component)
7. **overview/danger-zone.tsx** - Delete button linking to delete launcher

## Helpers Created

1. **lib/instance/containers.ts** - `containerState()` function to convert ContainerStatus to displayable tone and words
2. **lib/instance/tab-nav.ts** - `useTabNav()` hook for tab navigation
3. **lib/apps/people.ts** - `groupLink()` function to generate HTML links to people app group pages

## Test Files

1. **test/instance-containers.test.ts** - Tests for containerState function (9 tests)
2. **components/instance/overview/overview-tab.test.tsx** - Comprehensive Overview tests (24 tests total):
   - label saves and says what people now see
   - label save refusal shows inline
   - facts list
   - who is in it links to the Groups tab
   - containers: 4 of 5 running, restarting (3 times), refresh
   - last op and newest backup lines; show steps opens the sheet
   - sign-in notes are sanitised
   - danger zone delete button
   - phone layout: containers first
   - no accessibility violations

## Test Results

### Focused Overview Tests
```
Test Files  7 passed (7)
Tests  24 passed (24)
Duration  ~3s
```

### Full UI Test Suite
```
Test Files  101 passed (101)
Tests  1084 passed (1084)
Duration  10.04s
```

### Typecheck
```
✓ All workspaces passed typecheck with no errors
```

### Parity Check
```
✓ node ui/scripts/parity.mjs --check
  (no output = success)
```

## Parity Lines Ticked

Added 12 ticks to `ui/parity-ticks.json`:
- test `TestHubOverviewNotesSanitised`
- value `data-page-tab-go="groups"`
- hook `data-pg-label`
- hook `data-pg-label-save`
- hook `data-pg-label-result`
- id `#pg-label`
- hook `data-compose-project`
- hook `data-runs-on`
- hook `data-pg-containers`
- hook `data-pg-containers-reload`
- id `#inst-lastop`

All ticks validated and parity document regenerated successfully.

## Key Implementation Details

### Responsive Layout
Used CSS grid with `order-1` and `order-2` classes for mobile-first design:
- Desktop: instance card left, containers/lastop/notes/danger right (2 columns)
- Phone: single column with containers first (better mobile UX)

### Data Fetching
- useCatalog: get app names and manifest data
- useInstance: get instance details
- useQuery for containers status (GET /api/templates/status/{id})
- useQuery for backups (GET /api/instances/{id}/backups)
- useLastOp hook from lib/instance/queries
- useMutation for label saves (PATCH /api/instances/{id})

### HTML Sanitization
SafeHtml component strips dangerous HTML:
- Removes `<img>` tags with onerror attributes
- Prevents XSS attacks in sign-in notes

### Group Links
groupLink() generates HTML anchor tags with proper escaping:
- Escapes group names
- Uses window.__PEOPLE_URL__ or defaults to 'https://people.example.org/'
- Rendered via dangerouslySetInnerHTML (safe: escapes group name)

### Date and Size Formatting
- formatDate: "22 Dec 2026, 07:41" format
- formatSize: converts bytes to B/KB/MB/GB with 1 decimal place

### Container State Words
containerState() helper handles:
- Regular containers: running, restarting, stopped, missing
- Job containers: done, failed, missing, running, pending

## Files Modified

1. **components/instance/instance-page.tsx** - Removed 'overview' from LATER object, added OverviewTab case
2. **components/op/op-progress-context.tsx** - Added optional progress prop for test spies
3. **test/instance-render.tsx** - Added opProgress to PageProviders spies interface
4. **components/instance/instance-page.test.tsx** - Fixed Unicode curly quotes, removed 'overview' from placeholder tests

## Commit
Ready to commit with message:
```
feat(ui): Overview cards: label, facts, containers, last operation, sign-in notes, danger zone
```
