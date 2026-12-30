# Fornivo

Fornivo is an experiment in checking whether a linked workbook can be handed to a recipient who has no access to the sender's account.

## Local Gate 0

This macOS experiment uses synthetic workbooks only. It requires Python 3.11+, JDK 11 and LibreOffice with its Java UNO bridge in the standard Applications folder. It was tested with LibreOffice Calc 25.2.5.2 on Apple Silicon.

```sh
python3 -m unittest -v
python3 -m gate0.run
```

The second command opens a new headless Calc process with a fresh profile for each observation. It reads the saved XLSX value separately from the formatted Calc cell text on opening with link updates disabled. For each complete pair, another process requests a full link update, recalculates and reads both the linked value and formula result. Macros are disabled. Only exact generated fixtures are accepted. The refresh profile trusts only the temporary directory containing those generated inputs. Never use this probe with user documents.

The stale report is identical in the missing, rate 3 and rate 4 cases. The missing case must block even when it shows 20. The other two must open at 20 and recalculate to 30 and 40 respectively. A separate fresh control must show and recalculate to 30. Each run stores workbook copies, observations and a digest index in a new private directory under `.evidence/`.

**Refresh required.** The stale workbook retains its original cache. Opening with updates disabled can still show 20. These checks cover one formula in one named engine. They do not establish Excel behavior, business correctness, delivery readiness or a live Box and Sprites 2 verification. The local processes share the host and provide no network isolation. No files are uploaded or shared.

## Gate 0 on Sprites 2

The live experiment uses a manually operated controller and a separate clean Ubuntu template. Only the controller has the Box label. Its probe checks the provider account, folder owners, sharing flags and versions before passing any workbook to a verifier. It records private identifiers locally. A fixture-only Box account is essential because Box authorization covers the account.

Each verifier forks the same clean checkpoint with an ephemeral disk, no usable connectors and a host policy denying outbound internet access. It gets one case at a time. The missing control receives only the report. The two stale runs each receive their exact ZIP. After the Box source changes to rate 4, the offline replay receives the original rate-3 ZIP. The fresh control uses a generated report with a saved value of 30 and the preserved source. The verifier compares the actual link value, formula, numeric result, displayed text and error code.

The worker entry point is `python3 -m gate0.worker CASE DIGEST`. It expects the fixed input named `payload`, the compiled CalcProbe bridge under `/home/sprite/fornivo`, and the Linux LibreOffice Java bindings. The digest is the SHA-256 of the transferred payload. The controller and worker entry points are experiment components. Provisioning, policy changes, input transfer, evidence collection and cleanup were operator-driven. No cloud operations run during unit tests.

A historical receipt covers the exact versions and hashes it records. Returning to a release requires another Box check. A newer input marks the earlier release outdated even if the original ZIP still reproduces its result. The ZIP includes the whole source workbook and must be extracted with the relative layout intact. Only refresh links after checking the included files and their origin.
