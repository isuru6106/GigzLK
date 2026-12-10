# Listing PostgreSQL attachment and shared Auth pool review

10 December 2026. Based on Draft #300 `f4f4079f65ecda31590a5256ac3f3f8c052bb6f9`,
whose parent main is `c50721d`. This branch depends on #300; it must be reviewed
after that contract foundation. No existing checkout was synchronized or rebased.

## Maker-checker verdict on #300

PASS for merging the isolated contract foundation, not for activation or complete
domain attachment. The listing handler awaits entry, non-terminal close recording,
settlement and uncertainty outside its business SQL locks. The pre-COMMIT checks
remain synchronous local snapshots. Listing scope is separate from AdmissionBinding
and CANCEL_LOGIN. BFF receipt insertion uses the same bounded transaction query as
intent completion. MarketplaceListingReceiptWriter in #300 is only an interface,
not a remote writer implementation. The forwarding helper supplies no pool or
authority of its own and retains Auth's post-cleanup disclosure callback. Browser
custody/wire policy remains a proposal, not an enabled endpoint or joint acceptance.

## This increment

- Parameterize #297's store/leased worker with an explicit scope codec. The default
  Auth codec is unchanged. The dedicated listing codec validates the exact
  domain/action/method/resource and original publisher/listing/revision/session/
  context/epoch/fence. Foreign rows are rejected before leasing or mutation.
- PostgresListingJournal implements #300's awaited port. A retained root ticket
  guards the operation while a distinct immutable Marketplace receipt identity
  is allocated in listing_progress. HTTP close acknowledgement is informational,
  non-terminal evidence; it cannot release the root guard. An additive trigger
  prevents known closure from being reclassified as rollback.
- LocalListingTicketAuthority consumes an explicitly supplied protected local
  snapshot; it neither provisions nor verifies an issuer itself. Its default
  current-authority callback denies. Real monotonic/wall clocks, boot binding,
  rollback checks, original horizon and permit-minus-margin bounds apply. Test
  issuer/worker/current decisions are labelled synthetic, not production grants.
- PostgresMarketplaceListingReceiptWriter writes and verifies an immutable receipt
  through the same query closure as the actual JobPublication.close transaction.
  The optional server-only attachment bounds acquisition/query/lock work and never
  sends a misleading ROLLBACK after submitted COMMIT. Existing HTTP controllers
  supply no attachment and accept no new wire fields.
- ListingReceiptVerifier requires exact positive BFF and Marketplace stage receipts
  plus independent current settlement authority. Absence, conflict, failed lookup
  or denied authority is unknown. The leased worker never repeats the close.
  NO_WRITE_CONFIRMED intentionally denies without a reviewed positive no-write
  evidence interface; this includes otherwise definitive-denial/duplicate paths.
- The explicit sharedAuthAttachment bridge uses #300's bindSharedAuthAttachment
  and the actual #296 RecoveryDomainAttachmentFactory. Combined tests instantiate
  the real DatabaseService; discovery and driver share its one five-connection
  pool. The fixture inventory is eight configured connections, sampled separately
  from any production or replica-wide measurement.

## Verification layers and limitations

| Executed verification | Result |
|---|---|
| Experiment unit tests | 39 passed |
| Dependency compatibility | 11 passed |
| Existing restricted PostgreSQL | 12 passed |
| Combined real Auth/BFF/shared-pool factory | 10 passed |
| Existing persistence/native HTTPS | 13 passed |
| New real listing journal/BFF/Marketplace SQL | 5 passed |
| Existing Marketplace regressions in owned UTF-8 DB | 46 passed, including nested cases |
| BFF unit/regression | 127 passed |
| Listing HTTP/PostgreSQL | 25 passed |
| Auth/BFF/TLS | 25 passed |
| Auth unit / HTTP | 879 / 86 passed |
| Auth, Marketplace service and BFF builds | Passed |
| Experiment/BFF typecheck and lint; dependency tree; diff checks | Passed |

The five new cases cover actual dual business receipts and journal settlement;
lost actual BFF completion ACK with retained known closure and leased idempotent
reconciliation; SQL rejection of rollback for a known closure; atomic Marketplace
receipt/close rollback; default denial; and revocation observed after a real
row-lock wait. The final case uses a separate lock-holder connection. These use
real clocks, restricted LOGINs and PostgreSQL, but synthetic session/CSRF/publisher/
issuer/restore authority and an in-process Marketplace attachment. They are not
a deployed signed cross-process listing handoff.

The ten shared-pool Auth cases preserve the existing synchronous SQLite settlement
fixture. They verify real Auth SQL, independent revocation and post-cleanup
expiry/disclosure barriers through the actual factory, NOT PostgreSQL settlement
of Auth lifecycle callbacks. The separate 25-case TLS suite is distinct evidence.

Initial runs exposed corrected fixture issues: wrong inherited restore epoch,
pool wait instead of row wait, obsolete pool-total assertion, missing explicit
Marketplace test URL and Windows default non-UTF-8 encoding. An earlier concurrent
native HTTPS test also expired its existing 1000ms fixture timeout; the unchanged
test passed in subsequent complete runs. No production deadline was increased.

## Still blocking a full attachment and unlock

1. Member 2 must review/export an awaitable durable Auth entry/settlement boundary
   outside application locks. #300 changes only listing persistence; Auth's
   RecoveryLifecyclePort still requires synchronous durable settlement. A pg
   Promise, deferred in-memory acknowledgement or fire-and-forget write cannot
   satisfy it. No accepting PostgreSQL Auth lifecycle is claimed here.
2. Agree positive exact-operation no-write/rollback evidence, original-root
   duplicate recovery and local Auth/BFF quarantined-capacity recovery. The new
   verifier conservatively retains guards when those interfaces are absent.
3. Jointly review trusted cross-process Marketplace receipt-context delivery;
   there is no approved new wire field. Real session/custody, publisher/CSRF,
   listing issuer/grant registration and disclosure races remain dependencies.
4. Independently protected, rollback-resistant restore/settlement authority,
   provisioning/key ownership and separate backup domains remain unimplemented.
   Separate test databases share one owned cluster; that is not physical restore
   independence. Candidate 002/003 DDL is owner-applied only, not a production
   migration or a modification to applied migrations.
5. Measure nested dependency/application/ingress deadlines, settlement margin,
   complete replica/cluster capacity and authenticated receiver-boundary timing.
   Real clocks/TLS alone prove none of those deployment guarantees.

Normal runtime imports no new composition. domainAttachmentReady stays false,
worker daemon startup and createDomainRuntime deny, and no activation switches,
credentials, roles, migrations, business transport or production grants are enabled.
All remaining contract/wiring work and joint negative/uncertain-outcome verification
must precede the final scoped security review and explicit environment approval.
That review itself is not started by this increment.
