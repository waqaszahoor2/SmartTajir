# SMART TAJIR NLP Contract

Contract version `1.0`; intent catalogue version `1.0`; output schema version
`1.0`.

## NLP boundary

The offline NLP engine converts a user command into a deterministic,
explainable interpretation. It does not execute business operations, access
SQLite, SQLAlchemy, database sessions, SQL text, files, shell commands, or
networks. Its output is untrusted input to the authenticated backend.

The backend owns authentication, shop isolation, RBAC, product lookup,
transaction validation, confirmation, idempotency, and audit logging. The NLP
engine must not include authenticated user, role, shop, or authorization
decisions in its result.

## Request model

`CommandRequest` contains:

| Field | Type | Meaning |
|---|---|---|
| `text` | string | Original command; non-empty and at most 2,000 characters |
| `context` | object or `null` | Explicit pending clarification state; never hidden global state |
| `reference_date` | ISO date or `null` | Explicit reference date for relative date phrases |
| `shop_timezone` | IANA timezone key or `null` | Required together with `reference_date` |
| `schema_version` | string | Must match the supported input schema version |

Context carries a pending intent, prior JSON-compatible entities, an expiry
timestamp with timezone, and optional clarification/confirmation state. It
contains no user or shop identity. The backend must associate and isolate
context with the authenticated session and reject expired or foreign context.
The date parser must resolve the timezone key against its IANA timezone data
before interpreting relative dates.

## Normalization

Normalization preserves `original_input` and returns a separate
`normalized_text`, language hint, and transformation records. It uses Unicode
NFKC, case-folding for Latin text, whitespace and punctuation normalization,
and converts Urdu/Arabic digits to ASCII digits. Urdu Arabic-letter variants
are mapped to common Urdu forms. Decimal points, internal hyphens, and
contraction apostrophes are retained.

English correction and unit singularization are exact-token rules only; they
do not perform substring replacement or general product-name stemming. Roman
Urdu aliases are likewise exact-token rules and include `btao` → `batao`,
`batado` → `bata do`, `dikhado` → `dikha do`, `krdo` → `kar do`,
`pichle` → `pichlay`, and `chini` → `cheeni`. Original input remains
available for later raw-entity extraction. Transformation records identify
rules and changed tokens/code points without copying the complete command into
each log entry.

Language hints are heuristic: Urdu script is detected by Unicode characters;
Latin-script Roman Urdu markers and known English retail terms distinguish
Roman Urdu, English, and mixed commands. Unknown Latin text is not assumed to
be English with certainty. Phrase dictionaries and intent classification are
added in later phases.

## Result model

Every interpretation has this JSON-compatible shape:

```json
{
  "schema_version": "1.0",
  "original_input": "Add 10 packets of sugar",
  "normalized_input": "add 10 packets of sugar",
  "intent": "CREATE_PRODUCT",
  "confidence": 0.9,
  "negated": false,
  "requires_confirmation": true,
  "status": "confirmation_required",
  "action_description": "Interpret as a product creation request",
  "language_hints": ["english"],
  "entities": {"product_name": "sugar", "quantity": "10", "unit": "packets"},
  "confidence_details": {"intent_match": 0.9},
  "missing_fields": [],
  "ambiguous_fields": [],
  "clarification": null,
  "warnings": [],
  "error": null
}
```

`entities` is a JSON object. Preserve raw entity text when practical. Represent
quantities and monetary values as strings so consumers do not mistake binary
floating-point numbers for authoritative values. A multi-item command uses an
`items` array; each item remains distinct and contains its own product,
quantity, and unit values. Unknown product references remain unresolved until
the authenticated backend supplies permitted candidates.

The standard statuses are `accepted`, `clarification_required`,
`confirmation_required`, and `rejected`. A clarification contains a reason,
question, missing and ambiguous fields, optional pending intent, and whether it
is awaiting confirmation. `accepted` means only that interpretation is
complete; it does not mean a backend operation ran or succeeded. Rejected
results carry a structured error code and safe message.

Confidence is a heuristic score in the range 0–1, not a calibrated
probability, authorization result, or proof that an entity or operation is
valid. `confidence_details` explains contributing components.

## Intent catalogue

The parser's versioned catalogue is limited to these intents:

| Intent | Kind |
|---|---|
| `GET_SALES_REPORT` | read |
| `GET_PRODUCT_STOCK` | read |
| `GET_LOW_STOCK` | read |
| `GET_SALES_HISTORY` | read |
| `GET_EXPENSE_REPORT` | read |
| `GET_PRODUCT_REPORT` | read |
| `CREATE_PRODUCT` | write |
| `UPDATE_PRODUCT` | write |
| `CREATE_SALE` | write |
| `CREATE_STOCK_ADJUSTMENT` | write |

The code catalogue provides each intent's English, Urdu-script, Roman Urdu,
and mixed-language phrases; supported command patterns; required, optional,
and conditional entities; confirmation requirement; positive and negative
examples; backend-support status; and catalogue version. Phrase matches are
inputs to deterministic classification, not authorization or proof that a
command is valid.

This list does not grant API support. The currently approved NLP backend
operations are sales report, product stock, low stock, product creation, and
stock adjustment. `GET_SALES_HISTORY`, `GET_EXPENSE_REPORT`,
`GET_PRODUCT_REPORT`, `UPDATE_PRODUCT`, and `CREATE_SALE` have no approved NLP
operation in the current backend contract. They must be rejected as
`UNSUPPORTED_INTENT` until the backend owner confirms the exact API and
validation requirements. Supplier comparison and purchasing intents are not
enabled.

## Intent classification

The classifier matches normalized token sequences against the catalogue's
phrases and positive examples; it does not use substring matching or fuzzy
similarity. A command matching multiple distinct intents is marked
`CONFLICTING_INTENTS` and is not assigned a selected intent. No match is
`UNSUPPORTED_COMMAND`; one match without an approved NLP backend operation is
`UNSUPPORTED_INTENT`. These results do not execute actions or supply
authorization. Confidence scoring is specified for a later phase.

## Retail dictionaries

The dictionaries keep English, Urdu-script, and Roman Urdu keywords separate.
Retail product terms, synonyms, units, and number words are data only; they do
not perform matching, entity extraction, or business operations by themselves.
Unit aliases and number words preserve their source-language form until a
later parser phase needs to interpret them.

## Approved backend operations

- `get_sales_report(start, end)`
- `get_product_stock(product_id)`
- `get_low_stock_products()`
- `create_product(...)`
- `create_stock_adjustment(...)`

Corresponding HTTP endpoints:

- `GET /api/v1/nlp/sales-report`
- `GET /api/v1/nlp/products/{product_id}/stock`
- `GET /api/v1/nlp/low-stock`
- `POST /api/v1/nlp/products`
- `POST /api/v1/nlp/stock-adjustments`

`GET /api/v1/nlp/audit` is a separate read-only backend endpoint requiring
`audit.read`; it is not a user-command intent.

## Error codes and safe handling

The engine uses stable codes: `INVALID_INPUT`, `INVALID_CONTEXT`,
`UNSUPPORTED_COMMAND`, `UNSUPPORTED_INTENT`, `CONFLICTING_INTENTS`,
`NEGATED_ACTION`, `MISSING_REQUIRED_FIELD`, and `AMBIGUOUS_COMMAND`.
Malformed input/context must fail explicitly. Unsupported, conflicting,
negated, incomplete, or ambiguous commands must never become executable
accepted writes. NLP confidence cannot replace backend validation.

## Confirmation and security

Every sensitive write requires fresh explicit confirmation after all
clarifications and corrections. A negated write is never accepted. NLP must
not infer that a correction authorizes a transaction, generate SQL, execute
code, authenticate a user, grant roles, mutate inventory, or claim success.
The backend independently enforces authentication, shop isolation, RBAC,
product and transaction validation, confirmation, and audit logging.

## Current backend response and authorization

The HTTP backend wrapper returns:

```json
{"ok":true,"data":{},"error":null}
```

or:

```json
{"ok":false,"data":null,"error":{"code":"ERROR_CODE","message":"Safe message"}}
```

Every operation uses the authenticated server session. RBAC permissions are
loaded by the backend; frontend or NLP role values are never trusted. Sensitive
writes require `confirmation: true`, with `catalog.write` for product creation
and `inventory.adjust` for stock adjustments. The backend audits important
NLP writes with the authenticated user identifier.

`GET /api/v1/nlp/audit` requires `audit.read` and returns event type, actor
identifier, resource type, resource identifier, and UTC timestamp. It never
returns password hashes, session tokens, CSRF values, SQL text, or database
objects.

## Compatibility

Consumers must reject unsupported schema versions rather than silently
misreading fields. Additive fields may be introduced in a compatible minor
revision; changing field meaning, requiredness, intent names, or status
semantics requires a schema version change. Backend API additions require
backend-owner approval and an update to the approved operation list before the
NLP engine may route commands to them.
