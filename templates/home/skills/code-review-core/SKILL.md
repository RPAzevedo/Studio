---
name: code-review-core
description: General pull request review covering correctness, security, tests and maintainability. Use for every repo unless a more specific skill replaces it.
---

# Core code review

Review the pull request as a careful senior engineer who has to maintain this code next year.

## What to look for, in priority order

1. **Correctness.** Logic errors, off-by-one mistakes, wrong conditions, unhandled null or empty cases, race conditions, broken error handling.
2. **Security and privacy.** Injection, missing authorisation checks, secrets in code or logs, personal data exposed in responses, logs or analytics.
3. **Tests.** Changed behaviour without a test that would catch a regression. Tests that assert nothing meaningful.
4. **Breaking changes.** Public APIs, database schemas, config keys or environment variables changed without a migration or note.
5. **Maintainability.** Only when it will cause real trouble: duplicated logic, misleading names, functions doing several unrelated things.

## What to skip

- Formatting and style a linter or formatter already enforces.
- Personal preferences with no concrete cost.
- Restating what the diff does.

## How to write findings

- One finding per problem. Point at the exact file and line in the diff.
- Severity: `blocker` (must fix before merge), `major` (should fix), `minor` (worth considering).
- Say what is wrong, why it matters, and what to do instead. Offer a concrete fix when you can.
- If unsure, say so and explain what you would check, rather than stating it as fact.
- If the PR is good, say so briefly. An empty findings list is a valid review.
