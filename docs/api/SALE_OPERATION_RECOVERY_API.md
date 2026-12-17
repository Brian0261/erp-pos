# POS-RECOVERY-HARDENING-A — durable recovery protocol v1

Integrated in `master` through PR #7 (squash `4756669c69f4f974fe46a8e37956be337ed78501`, built on `77c53fa3c4b33f3dff5271559409edd56a3f772a`).
The client interpretation of every answer is specified in "Client interpretation of answers (COMM-RECOVERY-1)" below.
This document does not authorize deployment. Administrative continuity belongs to B.

## REST contract

All four routes require an authenticated opaque cookie session (SEC-SESSION-1D, CORE-ADR-006; mutations also carry the
session contract's CSRF header; JWT no longer exists) and ADMIN, SUPERVISOR or CAJERO. Every role accesses only its own
`(actor_user_id, operation_id)` identities. Actor UUID comes exclusively from the authenticated principal.
Recovery responses, including errors, use `Cache-Control: no-store`. Unauthenticated requests receive401,
disallowed roles403, and foreign or absent operations404 without disclosing existence.

| Method and route | Behavior |
| --- | --- |
| POST `/api/v1/sales/operations` |201; prepare an immutable command idempotently, without commercial effects |
| GET `/api/v1/sales/operations` |200; owner page `{items,page,size,totalItems,totalPages}` |
| GET `/api/v1/sales/operations/{operationId}` |200; owner detail and recoverable command when PREPARED |
| POST `/api/v1/sales/operations/{operationId}/cancel` |200; PREPARED to terminal CANCELLED; repeating cancellation is harmless |

Preparation body:

```json
{
  "protocolVersion": 1,
  "origin": "POS",
  "operationId": "00000000-0000-4000-8000-000000000001",
  "command": {"operationId":"00000000-0000-4000-8000-000000000001","warehouseId":1,"confirmedTotal":10,"items":[{"productId":1,"quantity":1,"confirmedUnitPrice":10,"discountAmount":0}],"payments":[{"paymentMethod":"CASH","amount":10,"reference":null}]},
  "quoteId": null,
  "quoteCommand": null,
  "receiptIntent": {"receiptType":"TICKET","payload":null}
}
```

This is a synthetic schema example, not a request to execute against an existing environment.
POS requires command.operationId to equal the envelope identity. Receipt intent is TICKET with no payload,
or RECEIPT/INVOICE with the existing create-from-sale payload (`documentType`, `billingSeriesId`,
`customerName`, `customerDocument`). Quote origin requires quoteId and the existing conversion request
in quoteCommand, command=null and receiptIntent=null. Preparation and conversion share canonical mapping.
No actor, cash owner, sale result or execution source can be supplied by the client.

Page defaults: page0, size20; accepted page0..100000 and size1..100. Optional state is
PREPARED/COMPLETED/CANCELLED. `attention=true` selects pending preparations, unavailable results,
or completed operations with pending electronic intent. Stable ordering is created_at DESC,operation_id.
Invalid pagination/UUID gives400; invalid business content422. Line limits:200items and20payments.

Operation response fields: operationId, protocolVersion, origin, state, cashRegisterSessionId, saleId,
quoteId, command, quoteCommand, receiptIntent, documentId, documentStatus, receiptState, createdAt, updatedAt.
List rows omit command snapshots and receipt customer data. Detail returns snapshots only while PREPARED.
Legacy results have protocolVersion0/originLEGACY and require conservative receipt review.

## State, idempotency and privacy

- PREPARED has no sale, payment, stock or cash effect. Multiple pending identities per owner are allowed.
- PREPARED can become COMPLETED atomically with the original checkout transaction, or CANCELLED.
- COMPLETED with a purged sale is exposed as RESULT_UNAVAILABLE. It never becomes PREPARED again.
- A second preparation must match the unchanged checkout-v1 hash and independent receipt/origin fingerprint.
  Different legitimate purchases always use different operationIds, even when all amounts and items match.
- A new direct sale or quote conversion without preparation gives409 OPERATION_PREPARATION_REQUIRED.
  Historical completed replays and V27 tombstones keep their prior semantics.
- Changed commands give409 OPERATION_CONTENT_MISMATCH; CANCELLED cannot execute; an unavailable result
  gives409 OPERATION_RESULT_UNAVAILABLE. Resource wait failures give409 OPERATION_BUSY and rollback.
- Original cash UUID ownership and OPEN status are revalidated under the cash row lock. A preparation
  cannot move to a replacement cash session. A completed result remains readable after closure.
- Completion removes command/quote snapshots. Pending electronic intent retains only data needed for creation;
  document linking and cancellation redact customer payload while preserving fingerprints and identity.
- Safe transition logs include actor, operation, transition/result and timestamp after commit. They contain no
  request body, credentials or payment/customer payload.

Execution continues through POST `/api/v1/sales` or POST `/api/v1/quotes/{id}/convert-to-sale` respectively.
There is no acknowledge or alternative checkout route. Opening/reloading a page performs no execution.
Lost prepare responses require owner GET verification and an explicit cashier decision. Completed recovery
never runs another commercial POST. A price conflict leaves the frozen identity intact; cancellation and a
new cashier confirmation are required to replace that intent.

### Certified rejection before storage

The existing201 durable response is unchanged. For POS only, eligible command/resource validation may
return422 with this additive, machine-readable rejection body:

```json
{
  "protocolVersion": 1,
  "operationId": "00000000-0000-4000-8000-000000000001",
  "actorUserId": "00000000-0000-4000-8000-000000000002",
  "origin": "POS",
  "code": "OPERATION_PREPARATION_REJECTED",
  "outcome": "NOT_STORED",
  "reasonCode": "COMMAND_INVALID"
}
```

`reasonCode` is the closed set COMMAND_INVALID/RESOURCE_UNAVAILABLE. The body contains no customer,
payment, command snapshot or credentials. It certifies the current preparation transaction, not a
permanent cancellation/tombstone or permission to replay a checkout.

The application holds the authenticated actor/UUID transaction lock and confirms no prior operation
before the eligible validation block. That block performs no commercial or operation writes. It returns
an internal rejected outcome instead of throwing a certificate-producing exception. The controller is
outside the transaction and maps the outcome only after the Spring proxy successfully completes it.
Repository, lock, encoding, authentication and commit failures are not classified as absence; a rollback
or commit failure cannot emit NOT_STORED. An existing durable operation is returned or conflicts, never
certified absent. Earlier structural/intent errors and other unclassified errors retain their existing
error contract and do not authorize release.

The POS accepts the certificate only from its preparation request, with matching protocol, UUID, origin,
actor and unchanged bound credential. It reveals an explicit confirmed discard action while preserving
products, amounts, payments and receipt fields for correction/revalidation. Discard sends no preparation
or checkout. Only a later explicit new checkout confirmation creates a new UUID. The certificate is
in-memory only; reload, subsequent server recovery or a credential change cannot authorize local release.
Timeout, response loss,5xx,401/403, unclassified conflicts/errors and a lone404 remain uncertain and
retain the frozen identity. A checkout error can never be interpreted as preparation absence.

Quote creator and converter are distinct: the existing ADMIN/SUPERVISOR/CAJERO conversion policy is
preserved without a new creator-only restriction. The durable operation still belongs exclusively to
the authenticated converter; quote authors cannot read/cancel another actor's operation.

## Client interpretation of answers (COMM-RECOVERY-1)

COMM-RECOVERY-1 changes no route, field, status, error code or persistence. It fixes how the POS and the quote conversion page
read the existing answers. An HTTP error never proves that a commercial mutation did not happen: the request may have committed
before the answer was lost, or may still be running.

Checkout (`POST /sales`), conversion (`POST /quotes/{id}/convert-to-sale`) and cancellation (`POST .../cancel`) answers:

| Answer | Client reading |
| --- | --- |
| Transport failure, HTTP 0, 408, 429, any 5xx (502/503/504 included), unreadable or unexpected body, non-HTTP error | Uncertain. «No se pudo confirmar si la venta se registró. No repitas el cobro. Comprueba el resultado de esta operación.» (conversion and cancellation have their own variants). The upstream message is never shown. |
| 400, 404, 422, uncoded 409 (for example stock or `Cash register session is not OPEN`), unknown code | Uncertain, same wording. An isolated 404 never releases an identity. |
| 409 `OPERATION_BUSY` | Uncertain and possibly running: «La operación está ocupada y podría estar ejecutándose…». Never proof of absence. |
| 409 `OPERATION_ALREADY_COMPLETED` (cancel), `OPERATION_RESULT_UNAVAILABLE` | Registered sale. Never presented as rejected; the identity is kept. |
| 409 `OPERATION_CONTENT_MISMATCH`, `OPERATION_PREPARATION_REQUIRED`, `OPERATION_CANCELLED` | That request was not applied; wording limited to that request, the frozen identity is kept and the original operation must still be checked. |
| 409 `PRICE_CONFIRMATION_REQUIRED` with a valid body (`confirmedTotal` and `proposedTotal` numbers or null, `changes` array of `productId`, `confirmedUnitPrice`, `currentUnitPrice`) | Price review; the frozen identity is kept and a new UUID is never generated. A malformed body is uncertain. |
| 401, 403, bound-session failure | Session wording. A 401/403 is not proof about the commercial effect. |

The only absence certificate remains the preparation body `OPERATION_PREPARATION_REJECTED` / `NOT_STORED`; no checkout, conversion
or cancellation answer can release an identity. The client never retries a commercial mutation automatically.

Reading an operation (`GET .../{operationId}`) is validated before any local transition: same identity, origin POS, protocol 1,
state/saleId/command consistent (`saleId` only when COMPLETED, a recoverable command only when PREPARED), and the original cash
and sale already known locally. Anything else leaves cart, payments, references and identity untouched. Then:

- COMPLETED: the sale is registered. The screen keeps the recovery context, shows «Esta venta ya se registró (Venta #N). No vuelvas a cobrarla.» and
  the fiscal state separately (receipt pending creation, located document, local DRAFT). Releasing the screen needs a second explicit confirmation. No checkout,
  preparation or document creation is ever sent by this read.
- `RESULT_UNAVAILABLE` (COMPLETED with `sale_id NULL`, a tombstone after an authorized purge): a registered operation whose detail is no longer available, never an absent sale.
  The reference (first 8 characters of the operation id) is kept and releasing is explicit.
- CANCELLED: not executable; the existing explicit revalidation and new-purchase confirmation apply.
- PREPARED: it can be kept or served later from Operaciones pendientes. It proves nothing about a checkout that may be in flight or about future effects of that identity:
  the cashier must not repeat the same purchase with another operation id.

Original cash register: after a recovered preparation fails at checkout, the client reads `GET /cash-registers/{id}` of the operation's own cash register.
Only a successful answer for that id with status CLOSED shows «La caja original #N ya está cerrada…» and withholds the resume action. The preparation is never moved to another cash register;
completed operations stay readable after the cash register closes.

Recent sales: `attention=true` (Por atender) excludes completed TICKET sales and its emptiness is not evidence that there are no recent charges. The POS offers the explicit
action «Consultar ventas recientes» (the existing unfiltered list and its pagination). It is user-initiated: no periodic polling and no call when the POS mounts.

## Concurrency and receipts

Lock order is quote when applicable, operation, original cash, sale, documents, series, catalog/stock.
Batch operations lock ordered IDs; advisory identity and row locks share the business transaction.
Waits are bounded locally, existing catalog-share and stock-NOWAIT rules remain active.
Cash closure acquires the same cash lock before computing totals. Sale void and all draft creators coordinate
before checking sale/document state. Purge locks its affected resources before child deletes, recomputes
candidate sets and preserves operation tombstones. Converted quote history blocks destructive purge.

Every create-from-sale entry point checks the operation owner and original electronic intent when available,
locks the sale before checking documents, reuses a single exactly compatible document and links it atomically.
Ambiguous/incompatible or cancelled historical documents require review. An original TICKET does not prevent
later legitimate manual billing. The V22 unique noncancelled sale_id index remains enforced and V28 revalidates it.
documentStatus is the actual local fiscal status: a linked DRAFT proves local creation only, not signing or acceptance.

## Migration and coordinated rollout

V28 additively extends sale_operations. V27 PK, unique sale_id, foreign keys and tombstones are preserved.
Existing rows become legacy COMPLETED, including sale_id=NULL. Duplicate active documents stop and roll back
the migration without repairing/deleting history. No historical migration is edited.

Future rollout must drain old checkout writers, apply V28 and cut over the matching backend/frontend together.
Old clients cannot execute unprepared new operations; no compatibility bypass is provided. Rollback requires
stopping new writes and preserving the expanded metadata; an old backend must not resume accepting bypass writes.
No rollout, scheduler, retention deletion job, administrative B screen or fiscal-provider change is part of A.

## COMM-RECOVERY-2 addendum — fiscal isolation and supervised cash close

COMM-RECOVERY-2 adds one read endpoint, three cash-supervision endpoints and one additive migration (V34). No existing route, field,
status or error code of the protocol above changes. Receipts issued by the owner in SUNAT Operaciones en Línea are outside InkToy
during the pilot (manual controlled register, see the [runbook](../deployment/SESSION_CUTOVER_RUNBOOK.md)).

### Fiscal issuance capability

`GET /api/v1/billing/issuance-status` — ADMIN, SUPERVISOR or CAJERO; `Cache-Control: no-store`; body `{ "mode": "SIMULATION" | "DISABLED" }`.

| Deployment profile (`app.security.auth.deployment-profile`) | Mode |
| --- | --- |
| `local`, `qa` | `SIMULATION` (the historical simulated issuance keeps working) |
| `preprod`, `production`, absent, unknown or invalid | `DISABLED` (fail closed) |

`DISABLED` cannot be reactivated by a series, a tax profile, an ADMIN action or any configuration. It is enforced in a use-case
decorator, after authentication/authorization and before any effect, correlative, persistence or provider call; the controller and the
frontend are not the authority. Provider adapters are unchanged.

| Operation while `DISABLED` | Result |
| --- | --- |
| Create/generate/sign/send a fiscal document, issue from a sale | `409 FISCAL_ISSUANCE_DISABLED`, `no-store`, nothing written |
| Prepare (`POST /sales/operations`) with `receiptIntent` RECEIPT or INVOICE | Certified rejection **before storage** (`NOT_STORED`, the existing contract); never converted to TICKET |
| Checkout (`POST /sales`) of an already prepared RECEIPT/INVOICE operation | `409 FISCAL_ISSUANCE_DISABLED` before the cash lock; the PREPARED operation is kept, not released |
| TICKET operations, quote conversions, historical reads | Unchanged |

Clients read `FISCAL_ISSUANCE_DISABLED` as «not executable», never as proof about another operation. An unknown, unreadable or
`DISABLED` capability never offers integrated issuance and never shows a DRAFT or simulated document as an official voucher.

### Cash supervision reads (R0, R1)

Both are `ADMIN` or `SUPERVISOR`, `no-store`, paginated (`page` ≥ 0, `size` 1–100, default 20) and stably ordered. Neither returns
snapshots, receipt payloads, customer identity, payment references or the administrative close reason. A user holding CAJERO
together with ADMIN/SUPERVISOR receives `403` (SEC-CASH-AUTHZ-1 combined-roles restriction is preserved).

- `GET /api/v1/cash-registers?status=OPEN|CLOSED&page&size` → `{ items, page, size, totalItems, totalPages }`. Item: `id`, `openedByUserId`,
  `openedByUsername`, `openedAt`, `closedAt`, `openingAmount`, `countedAmount`, `expectedCashAmount`, `differenceAmount`, `status`,
  `closeMode`, `closedByUserId`, `closedByUsername`, `preparedOperations`, `expectedCashEstimate`. `preparedOperations` and
  `expectedCashEstimate` (OPEN only: opening + cash received − change of COMPLETED sales) are **informational**; the definitive expected
  cash is calculated inside the lock when the cash is closed.
- `GET /api/v1/cash-registers/{id}/operations?state=PREPARED|COMPLETED|CANCELLED&page&size` → durable operations bound to that cash
  (`operationId`, `protocolVersion`, `origin`, `state`, `saleId`, `saleNumber`, `quoteId`, `receiptType`, `documentStatus`,
  `preparedTotal`, `createdAt`, `updatedAt`). `COMPLETED` with a null `saleId` is a result that is no longer retrievable.

### Administrative close (W1)

`POST /api/v1/cash-registers/{id}/administrative-close` — **ADMIN without CAJERO only** (DP-1 B). SUPERVISOR keeps read access and
cannot close another user's cash. Body `{ "countedAmount": number ≥ 0, "reason": string 10–400 characters, trimmed }`. Response: the
usual cash body (`status CLOSED`, `closeMode ADMINISTRATIVE`, `closedByUserId`, `closeReason`, expected/counted/difference).

| Answer | Meaning |
| --- | --- |
| 200 | This request won the single `OPEN → CLOSED` transition. The expected cash was calculated inside the cash-row lock (same lock order as checkout) |
| 400 / 422 | Invalid body (missing or negative `countedAmount`, reason outside 10–400 characters) |
| 403 | Not an ADMIN without CAJERO |
| 404 | Unknown cash |
| 409 `CASH_REGISTER_ALREADY_CLOSED` | The cash is already closed (by the owner or by another administrator); nothing changed |
| 409 `CASH_REGISTER_BUSY` | The cash lock could not be taken in time; nothing changed |
| 409 `CASH_REGISTER_OWNER_CLOSE_REQUIRED` | W1 on the administrator's own cash: it is closed with the ordinary close (`POST /{id}/close`), whose contract is unchanged |

Guarantees: sales, payments, stock movements and PREPARED operations are untouched. **PREPARED operations are neither completed nor
cancelled by the close.** They become not executable (checkout answers 409 because the cash is not OPEN); the owner can cancel them
and must register the sale again on an open cash. The difference between counted and expected cash is recorded, never hidden.

**Lost responses.** Exactly one request wins the transition, but a client must never claim that *its* request applied. After a
timeout, 5xx, 409, session loss or actor change the client only reads `GET /api/v1/cash-registers/{id}` and reports what it sees
(`CLOSED` + `ADMINISTRATIVE` + its verified identity = confirmed; anything else = inconclusive). A W1 is never retried automatically
and there is no action id: a second attempt after a confirmed close answers `CASH_REGISTER_ALREADY_CLOSED`.

### V34 — close attribution

V34 is the only migration of this phase and is additive: `cash_register_sessions.closed_by_user_id`, `close_mode`
(`OWNER`/`ADMINISTRATIVE`) and `close_reason`, with a foreign key, a consistency CHECK and an immutability trigger. The attribution is
written in the same UPDATE that sets `status = 'CLOSED'`. Cash sessions closed before V34 keep NULL attribution: authorship is never
invented, and the UI shows «autoría no registrada». Rollback is manual and listed in the runbook.
