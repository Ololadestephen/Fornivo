# Fornivo

Fornivo is an experiment in checking whether a linked workbook can be handed to a recipient who has no access to the sender's account.

## Review a release offline

Use Python 3.11+ on macOS or Linux with the dependency in `requirements.txt`. The CLI works on a private local snapshot. It makes no Box or Fly requests.

Try a synthetic report whose linked source lives in a subfolder. The commands use a temporary directory for both the workbooks and the ledger.

```sh
demo=$(mktemp -d)
python3 -c 'import sys; from pathlib import Path; from tests.samples import snapshot; snapshot(Path(sys.argv[1]))' "$demo"
python3 -m fornivo "$demo" --report May/Forecast.xlsx --ledger "$demo/history.sqlite"
python3 -m fornivo "$demo" --history --ledger "$demo/history.sqlite"
```

1. Review both file paths, versions, hashes and saved cell values. Approval covers both **entire workbooks**, including data outside the linked cells. Decline if any part of either file should stay private.
2. Keep the release ID. Run with `--reopen ID` in place of `--history` to check both dependencies again. The demo stays `UNVERIFIED` and cannot export.
3. For a release with matching historical evidence, supply `--evidence DIRECTORY --index-sha256 TRUSTED_DIGEST --case CASE --output NEW.zip` when reopening. Verify the index digest independently with the operator. A digest supplied by the workbook or its sender cannot establish trust. The importer checks the recorded missing-source control, separate worker lineage, isolation, exact versions, workbook bytes, ZIP digest and Calc observations. Export requires separate confirmation and refuses to overwrite files.

**REFRESH REQUIRED** means the recipient must extract both files together, preserve the relative folders and refresh trusted links to reproduce the recorded calculation. The original saved value and the initial display can differ from the recalculated value. The ZIP preserves both original files byte for byte. No refreshed copy is generated.

### What the statuses mean

| Check | Possible results |
| --- | --- |
| Currentness against the selected snapshot | `CURRENT` for matching pins, `OUTDATED` for changed inputs, `BLOCKED` for missing inputs, `UNKNOWN` when comparison fails |
| Recipient readiness for the archived versions | `UNVERIFIED`, `BLOCKED`, `REFRESH REQUIRED` or `VERIFIED ON TESTED ENGINE` |

A previous receipt stays with its version. Changed or unavailable inputs invalidate approval. Review a new release for changed files. A snapshot can only establish what was present when captured. New independent engine observations and current Box checks require the live controller. The M2 transport rehearsal is mock-only and cannot authorize export.

### Snapshot and supported workbooks

A snapshot contains `box.json` and workbook copies at their exact relative paths. The JSON object has a numeric-string `root` folder ID and an `items` array. Each entry has `kind` (`file` or `folder`), `name`, `id` and `parent`. A file also needs a numeric-string `version` ID, string `etag`, integer byte `size` and hexadecimal `sha1`. The private manifest adds computed SHA-256 digests. Keep the snapshot, evidence and SQLite ledger private. The ledger stores workbook bytes, pins, decisions and receipts locally, without encryption. Its default path is `.evidence/releases.sqlite`.

The resolver follows workbook relationships to one direct relative XLSX source in the same folder or a child folder. The supported subset uses visible numeric sheets and a direct external A1 cell reference with at most one arithmetic operation against a numeric literal. Each workbook is limited to 8 MiB with at most 128 parts. Extra features such as styling parts, macros, connections, additional linked books or unsupported formulas block review. The historical Gate 0 importer supports one checked formula cell. It makes no claim about Excel or other engines.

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
