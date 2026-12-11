# Governance Model

## Overview

The event registry follows a **distributed ownership model** with centralized validation. Each domain has designated owners who approve changes, while automated tooling enforces consistency.

## Ownership Model

### Domain Ownership

Each domain has one or more **domain owners** responsible for:
- Reviewing PRs for their domain
- Ensuring event schemas align with domain model
- Coordinating breaking changes with consumers
- Maintaining documentation

#### Domain Owner Responsibilities
- **Review PRs** within 24 hours (business days)
- **Validate** business logic correctness
- **Coordinate** with consumer teams for breaking changes
- **Document** design decisions in metadata notes
- **Monitor** adoption of new events

#### Example Domain Assignments
```
orders/ → Orders team (orders-service)
billing/ → Billing team (billing-service)
shipping/ → Logistics team (shipping-service)
inventory/ → Inventory team (inventory-service)
customer-support/ → Support team (support-service)
```

### Event Ownership

Each event has a single **producer service** (defined in metadata.json):
```json
{
  "owner": "orders-service",
  "domain": "orders",
  "eventName": "OrderCreated"
}
```

**Producer responsibilities**:
- Emit events that match the registered schema
- Notify consumers before deprecating events
- Coordinate version migrations

### Services List

`conventions/services.json` names every service once. A `metadata.json` `owner` or `consumers` entry refers to a real service when it is in that list and follows the service naming rule in [naming.md](naming.md#service-names) (lowercase kebab-case ending in `-service`).

```json
{ "services": [ { "name": "orders-service", "description": "Produces order events and reacts to shipping events." } ] }
```

- To use a new service in metadata, add it to the list in the same PR.
- A service is not tied to one domain. One service can own events in several domains, so the check does not compare `owner` with `domain`.
- `events/test` (`test-service`) is an intentional negative fixture and is not listed.

CI checks the list in two places:
- `node tools/validate-schema.js --all` fails an event whose `owner` or a `consumers` entry is not in the list or breaks the naming rule. The error names the `metadata.json` file and the entry.
- `node tools/validate-schema.js --check-services` checks the list itself (each service named once, valid names) and the CODEOWNERS coverage described below.

If the list is missing or broken, `--all` reports that once and fails, and does not repeat it for every event. `--check-services` names the bad entry.

Both run in the Schema Validation workflow, under its existing path filter, which includes `conventions/services.json` and `.github/CODEOWNERS`. `--check-services` runs first, so a broken list is named before the other steps. The workflow is not a required status check, so a failure is visible on the PR and does not block the merge.

## Change Approval Process

### Adding a New Event

1. **Developer creates PR** with:
   - `events/{domain}/{EventName}/v1/schema.json`
   - `events/{domain}/{EventName}/v1/metadata.json`
   - `events/{domain}/{EventName}/v1/examples/sample.json`

2. **CI Pipeline validates automatically**:
   - Schema is valid JSON Schema
   - Naming conventions followed
   - Example validates against schema
   - All required files present

3. **Domain owner reviews**:
   - Business logic correctness
   - Event name appropriateness
   - Property completeness
   - Alignment with domain model

4. **Approval and merge**:
   - Domain owner approves
   - PR is merged to main
   - CI generates contracts, packs them, and on main publishes the EventContracts package to GitHub Packages

5. **CDK deployment**:
   - Infrastructure provisioned automatically
   - Queues, exchanges, bindings created

### Modifying an Existing Event

#### Additive Changes (Backward-Compatible)

**Allowed without version bump**:
- Adding optional properties
- Relaxing constraints
- Improving descriptions

**Process**:
1. Update `schema.json` in place (same version folder)
2. Update examples if needed
3. Submit PR with clear description
4. Domain owner reviews and approves
5. CI validates backward compatibility
6. Merge triggers contract regeneration

#### Breaking Changes (Requires New Version)

**Process**:
1. Create new version folder: `events/{domain}/{EventName}/v2/`
2. Copy v1 content as starting point
3. Make breaking changes
4. Document changes in metadata notes
5. Update `replacedBy` field in v1 metadata
6. Submit PR with migration guide
7. Domain owner + affected consumers review
8. Coordinate deployment timeline
9. Support both versions during transition

**Example metadata for v1 after v2 is introduced**:
```json
{
  "version": "v1",
  "status": "deprecated",
  "deprecatedAt": "2026-06-01",
  "sunsetDate": "2026-12-01",
  "replacedBy": "v2",
  "notes": "Deprecated in favor of v2. See docs/migrations/OrderCreated-v1-to-v2.md"
}
```

### Deprecating an Event

**Process**:
1. Update metadata status to "deprecated"
2. Set deprecation date and sunset date (minimum 6 months apart)
3. Notify all consumers listed in metadata
4. Submit PR with deprecation plan
5. Monitor consumer migration
6. After sunset date, update status to "retired"
7. Stop emitting events

**Lifecycle states**:
- `active` — Fully supported, recommended for new consumers
- `deprecated` — Supported but discouraged, migration recommended
- `sunset` — Support ending soon, migration required
- `retired` — No longer emitted, kept for historical reference

### Lifecycle checks in CI

Schema validation reads `deprecatedAt` and `sunsetDate` when they are present. Both must be real dates in `YYYY-MM-DD` form. `sunsetDate` must be at least six months after `deprecatedAt`. `active` events omit these dates.

- A `deprecated` event that still lists consumers produces a warning. Consumers stay listed during the migration window.
- A `sunset` or `retired` event that still lists consumers fails validation. The consumer generator does not scaffold those versions.
- A `sunsetDate` that is already past fails validation until `status` is `retired` and `consumers` is empty.

Correlation and tracing travel in the CloudEvents envelope headers, not in the event schema. See [envelope.md](envelope.md). Validation warns when a payload defines `correlationId`, and still passes. `node tools/validate-envelope.js --all` fails when an example does not validate as an envelope, when `type` does not match the folder, or when the owner behind `source` is not a listed service.

## Review Requirements

### Automated Checks (CI Must Pass)
- ✅ Schema validates against JSON Schema meta-schema
- ✅ All required files present (schema, metadata, example)
- ✅ Naming conventions followed
- ✅ Example validates against schema
- ✅ Backward compatibility (for updates to same version)
- ✅ No duplicate event names within domain
- ✅ Sunset and retired events do not list consumers, and a past sunset date is retired
- ✅ Every metadata owner and consumer is in `conventions/services.json`
- ✅ Every `events/{domain}/` folder has a CODEOWNERS entry
- ✅ Every example validates as a CloudEvents envelope, with `type` matching the folder and `source` the owner

### Human Review (Domain Owner)
- ✅ Event name accurately describes the business event
- ✅ Properties are complete and necessary
- ✅ Schema aligns with domain model
- ✅ Breaking changes justified and coordinated
- ✅ Metadata is accurate (owner, consumers)
- ✅ Examples use realistic data

## CODEOWNERS Configuration

`.github/CODEOWNERS` assigns an owner to each domain folder under `events/`, and to `conventions/`, `tools/` and `.github/` (which includes the workflows):

```
# Event registry governance
# The maintainer reviews changes.

* @seesharpdev

/events/orders/ @seesharpdev
/events/billing/ @seesharpdev
/events/shipping/ @seesharpdev
/events/test/ @seesharpdev

# Conventions and tools require maintainer approval
/conventions/ @seesharpdev
/tools/ @seesharpdev
/.github/ @seesharpdev
```

When you add a new domain folder under `events/`, add its `/events/{domain}/` line in the same PR. `node tools/validate-schema.js --check-services` reads the domains from the folder structure and fails when one has no entry. A catch-all `*` line does not count.

CODEOWNERS only routes review requests and documents ownership. The `main` ruleset does not require code-owner review. With a single maintainer, that requirement would only force a self-bypass.

## PR Requirements

### Required Information in PR Description

**For new events**:
```markdown
## New Event: {EventName}

### Purpose
[Why is this event needed?]

### Producer
[Which service will emit this event?]

### Consumers
[Which services will consume this event?]

### Payload
[Brief overview of key properties]

### Checklist
- [ ] Schema validates
- [ ] Example included
- [ ] Metadata complete
- [ ] Consumers notified
```

**For breaking changes**:
```markdown
## Breaking Change: {EventName} v1 → v2

### What Changed
[List breaking changes]

### Why
[Justification for breaking change]

### Impact
[Which consumers are affected?]

### Migration Plan
[How will consumers migrate?]

### Timeline
- Deprecation date: YYYY-MM-DD
- Sunset date: YYYY-MM-DD
- Support both versions until: YYYY-MM-DD

### Checklist
- [ ] v2 schema created
- [ ] v1 marked as deprecated
- [ ] Migration guide written
- [ ] All consumers notified
- [ ] Deployment coordinated
```

## Breaking Change Coordination

### Before Creating v2

1. **Discuss with consumers**
   - Send proposal to affected teams
   - Gather feedback
   - Consider alternatives to breaking changes

2. **Create migration guide**
   - Document what changed
   - Provide mapping from v1 to v2
   - Include code examples

3. **Agree on timeline**
   - Minimum 6 months for v1 deprecation
   - Coordinate deployments
   - Plan for edge cases

### During Transition Period

1. **Monitor adoption**
   - Track which consumers have migrated
   - Reach out to laggards
   - Offer support

2. **Support both versions**
   - Producers emit both v1 and v2
   - Consumers choose which to subscribe to
   - Routing handles both versions

3. **Communicate regularly**
   - Weekly status updates
   - Raise blockers early
   - Escalate if needed

### After Sunset Date

1. **Stop emitting v1**
2. **Update status to "retired"**
3. **Remove v1 infrastructure** (queues for v1)
4. **Archive documentation**

## Conflict Resolution

### Disagreements on Schema Design

**Escalation path**:
1. The producing service's owner makes the initial decision
2. If disputed, the maintainer decides

### Principle**: Prefer producer's perspective for event content (they know the domain), prefer consumer's perspective for naming and structure (they need to integrate).

### Blocked Breaking Changes

If consumers cannot migrate by sunset date:
1. **Extend deadline** (maximum 3 months)
2. **Provide migration support**
3. The maintainer sets the deadline when the timeline is critical

## Maintainer Responsibilities

The maintainer keeps:
- Validation tools (`validate-schema.js`, `check-compatibility.js`)
- CDK constructs for contract generation
- CI pipeline configuration
- The content-check term list (see below)
- Convention documents
- Cross-domain governance

The maintainer has **final say** on:
- Tooling changes
- Naming conventions
- JSON Schema standards
- CI/CD pipeline
- Breaking change policies

## Content Check

`.github/workflows/content-check.yml` searches tracked files on every pull request and on every push to `main`. It does not run on a local clone. GitHub runs it only after the workflow file is on the repository.

The search pattern is the repository Actions secret `FORBIDDEN_TERMS`. The value is a pipe-separated extended regular expression, passed to `git grep -n -I -i -E`. Matching is case-insensitive. Escape a literal `.` as `\.`, because the value is a regular expression, not a plain word list.

Keep that value in the secret. Do not commit it, and do not paste it into docs, comments, or commit messages.

Set or replace it on the GitHub repository (a repository secret, not an environment secret):

1. Open **Settings → Secrets and variables → Actions**.
2. Add or update a secret named `FORBIDDEN_TERMS`.

Or prompt for the value so it is not stored in shell history:

```bash
gh secret set FORBIDDEN_TERMS --repo seesharpdev/event-registry
```

What a run means:

- Secret missing or empty: the step prints `Term list is not configured. Skipping.` and succeeds. A green check does not mean the tree was searched.
- No matches: the step succeeds.
- Matches: the log shows only `file:line`, then the step fails. The matched line and the secret value are not printed.
- Only tracked text files are searched. Untracked files and binary files are skipped.

## Metrics and Monitoring

Track and review quarterly:
- **PR review time** (target: < 24 hours)
- **Schema compliance rate** (target: 100%)
- **Breaking change frequency** (minimize)
- **Deprecation timeline adherence** (target: 100%)
- **Consumer migration completion** (before sunset date)

## Security and Privacy

### PII Handling
- ❌ **Never** include real PII in example files
- ✅ Use fake/anonymized data
- ✅ Document sensitive fields in metadata
- ✅ Review for accidental PII exposure

### Access Control
- All changes via PR (no direct commits to main)
- CODEOWNERS records domain ownership and routes review requests (it does not block merges, see "CODEOWNERS Configuration")
- CI runs on all PRs (no bypass)
- Audit trail via Git history

### Compliance
- Event registry provides audit trail for compliance
- Schema versions are immutable once published
- Git log shows who changed what and when
- Metadata tracks data ownership

## Best Practices

### For Domain Owners
- ✅ Respond to PRs within 24 hours
- ✅ Be consistent across your domain
- ✅ Coordinate breaking changes early
- ✅ Keep metadata up to date

### For Contributors
- ✅ Discuss major changes before submitting PR
- ✅ Write clear PR descriptions
- ✅ Run validation tools locally first
- ✅ Include realistic examples
- ✅ Notify consumers of breaking changes

### For the Maintainer
- ✅ Keep validation rules clear and documented
- ✅ Improve tooling based on feedback
- ✅ Monitor adoption metrics
- ✅ Facilitate domain owner coordination
