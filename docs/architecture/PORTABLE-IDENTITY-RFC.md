---
title: "Portable identity and migration RFC"
status: accepted
owner: engineering
last_reviewed: 2026-12-01
source_of_truth: true
related:
  - CANVAS-DOCUMENT-SPEC.md
  - IMPORTER-SPEC.md
  - ../COMPATIBILITY.md
  - ../product/DECISION-REGISTER.md
  - ../product/PRODUCT-ROADMAP.md
  - ../prd/STYLING-EXPORT.md
---

# Portable identity and migration RFC

Resolves decision **D05** in the [decision register](../product/DECISION-REGISTER.md) and gates the M1 item "Schema/migration approval" in the [product roadmap](../product/PRODUCT-ROADMAP.md). Accepted on 1 December 2026 with the recommendations in the last section. The implementation landed in the unreleased tree with the tests listed under "Acceptance gates"; the points where the implementation differs from the first draft are recorded under "Accepted decisions".

## Problem

The local portable experiment (`format: "dmf-canvas-portable"`) gives every node a stable `id` and optional Excalidraw `source`. Three things are not settled:

1. **Where IDs come from.** Nodes for objects that came from schema 1/2 files are assigned IDs by migration. The current code appears to derive them from the owner's registration `id` (`js/canvas-instance.js`, around line 1342, which appends a counter on collision). [CANVAS-DOCUMENT-SPEC](CANVAS-DOCUMENT-SPEC.md) says not to infer identity from transient registration IDs. These two need to agree, or the spec needs changing. This should be confirmed by reading the code path, not assumed.
2. **Which version a portable document is written as.** `savePortableDocument()` picks the version from two things only: shapes (→ 3) and highlighters (→ 2), otherwise 1. It does not consider the schema 5 typography (ink, line height, letter spacing) or the new sticky paper colours that [styling and export](../prd/STYLING-EXPORT.md) says need a newer version. A document with styled Text or a new paper colour may therefore be written as version 1, which older readers accept and silently restyle. The acceptance test in that PRD ("older readers reject, rather than dropping") is not met for portable documents. This is from reading the code. I have not reproduced it in a browser, and no test currently calls `savePortableDocument()`.
3. **The spec and the code disagree on the version.** [CANVAS-DOCUMENT-SPEC](CANVAS-DOCUMENT-SPEC.md) describes only version 1. The code accepts 1–3 and [COMPATIBILITY](../COMPATIBILITY.md) describes 1–3, so the spec is stale.

## Proposed identity model

- **Node IDs are opaque and persisted.** A node keeps its ID for its whole life: across save, reload, duplicate (which gets a new ID) and migration. Format: the existing pattern `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`.
- **New objects get random IDs** (for example 128-bit random values, base32 or hex encoded) when created. IDs are not sequential and not based on position or registration order.
- **Legacy objects get IDs once, during migration,** from a deterministic function of the source file: the record's index in the file, prefixed with the schema version (for example `legacy-s2-0007`). Migration of the same file always gives the same IDs, which preserves the "deterministic migration" gate in the [CANVAS-DOCUMENT-SPEC](CANVAS-DOCUMENT-SPEC.md). Registration IDs are never used.
- **No document-level identity in this slice.** Documents have no ID. Adding one is a later optional field.
- **Excalidraw provenance stays in `source`.** `source.id` is the Excalidraw element ID. It is metadata only and never used as the node ID, so re-importing the same file creates new nodes and never silently merges into existing ones.

## Proposed version rule

Replace the two-condition rule with one function that computes the minimum version each record needs:

| Record needs | Minimum portable version |
| --- | --- |
| Plain objects, no shapes, no highlighter, no new typography or paper colour | 1 |
| Highlighter stroke | 2 |
| Shape | 3 |
| Schema 5 typography (ink, line height, letter spacing) or a new paper colour | 4, as [styling and export](../prd/STYLING-EXPORT.md) already specifies |

The writer uses the maximum across all nodes. The reader accepts 1–4 and rejects anything higher. Older readers reject version 4 because it is above their maximum. This means the writer must also run a rejection test against a version-3 reader fixture.

The same rule must be used by board files, clipboard transfers and portable documents, so the three stay consistent.

## Bounds

Current limits are 50 nodes and 1 MiB per portable document (`js/canvas-portable-data.js`). They are hard-coded and have no measured basis.

Proposal: keep 50 nodes and 1 MiB for the M1 gate, so nothing changes for users. Record the real limit as a measured value from the M1 fixtures, and raise it in a later version bump only after the importer report shows it is needed. Limits are not changed silently.

## Coordinates

Portable coordinates are **document world units**, measured from the document origin. Camera position and zoom are never saved, as [COMPATIBILITY](../COMPATIBILITY.md) already states. Excalidraw coordinates are translated to the origin on import, and the translation is recorded in the import report, not in the file.

## Connectors and bindings

Excalidraw arrows bound to shapes are not supported. The importer reports them as Converted (a two-point arrow with no binding) or Unsupported, following the fidelity levels in the [importer spec](IMPORTER-SPEC.md). A connector object type is a separate decision for a later milestone.

## Unknown fields and unknown node types

- A reader rejects an unknown node type with an error that names it. It never drops the node silently.
- Unknown fields inside a known node type are rejected too, for now. Retaining unknown fields needs an explicit `extensions` object, which this RFC does not add.

## Acceptance gates

Before the M1 gate can close:

1. Golden fixtures for schema 1 and schema 2 files, with the migrated portable output checked in and asserted byte-for-byte.
2. A test that migrating the same file twice gives identical IDs, and that reloading a saved portable document keeps every ID.
3. A test that `savePortableDocument()` writes version 4 for a document with styled Text or a new paper colour, and that a version-3 reader rejects it.
4. A test for each record type that proves the writer's version matches the rule table above.
5. The [CANVAS-DOCUMENT-SPEC](CANVAS-DOCUMENT-SPEC.md) is updated to match the code, including the version list.
6. The [COMPATIBILITY](../COMPATIBILITY.md) and changelog entries are written before any version change ships.

## Accepted decisions

1. **Legacy ID scheme:** `legacy-s<version>-<index>`, where `index` is the record's position in the file (originals first, then objects). Migration is deterministic, and registration IDs are no longer used. Originals keep their file ID only for the uniqueness check.
2. **Random ID format for new objects:** 128 bits as lowercase hex, prefixed `node-` (for example `node-3f9a…`, 37 characters). Chosen over base32 because it is easier to inspect and needs no encoding table.
3. **Version 4 for styling in portable documents:** accepted. Writers use the lowest version the content needs, and readers refuse a lower claimed version. The board loader applies the same rule to schema 5.
4. **Bounds for M1:** unchanged at 50 nodes and 1 MiB.
5. **Bindings:** bound Excalidraw arrows were already reported as Unsupported by the importer (`js/canvas-import-excalidraw.js`), so no code change was needed.
6. **Unknown fields:** rejected. The object validator returns fresh records and so drops unknown keys silently. The portable validator now compares input with output and refuses any key the validator would drop.

## Implementation notes

- **Originals registered by a host** get a random ID when they register, not a registration-derived one. Hosts reassign registration IDs on every visit, so no stable ID can come from them. Loading a portable document keeps the IDs in the file.
- **Shared rules** live in `js/canvas-portable-data.js`: `isSchema5Record`, `portableVersion`, `newPortableId` and the unknown-field check. `savePortableDocument()`, `loadPortableDocument()`, `loadDocument()` and `migrateLegacyDocument()` all use them.
- **Board loader:** `loadDocument()` refuses a version 4 board that carries schema 5 styling. It loads portable version 4 as board version 5.
- **Schema 5 migration:** `migrateLegacyDocument()` now accepts board versions 1–5. Earlier versions refuse styling.

## Findings from the first implementation pass

- The first draft of the predicate read raw typography, so a schema 2 record with no `ink` key looked like schema 5. It now applies the defaults first.
- `loadPortableDocument()` passed board version 4 to the loader, which would reject styled content once the loader gate is in place. It now passes 5.
