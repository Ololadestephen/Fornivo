"""Only public synthetic observations and byte-identical samples belong here."""

import json
import unittest
from pathlib import Path

from fornivo.public import matched_archive, sample_archives
from fornivo.release import digest
from fornivo.scope import Blocked
from gate0.fixture import hashes, package


class DemoEvidence(unittest.TestCase):
    def setUp(self):
        raw = Path("fornivo/web/demo.json").read_bytes()
        self.summary = json.loads(raw)
        self.cases = self.summary["cases"]
        self.downloads = sample_archives(raw)

    def test_only_public_question_and_recorded_topic_names(self):
        self.assertEqual(
            self.summary["recorded_question"],
            {
                "question": "What should the recipient do before using the figures?",
                "category": "refresh",
                "topics": ["recipient", "versions", "privacy"],
            },
        )

    def test_recorded_planner_contains_only_public_inputs_and_priorities(self):
        self.assertEqual(
            self.summary["recorded_plan"],
            {
                "goal": "safe",
                "category": "refresh",
                "tools": ["compare_versions", "check_delivery", "draft_recipient_note"],
            },
        )

    def test_public_probe_recordings_exclude_provider_and_private_metadata(self):
        record = self.summary["investigations"]
        self.assertEqual(
            set(record), {"current", "previous", "ceiling", "cases", "evidence"}
        )
        self.assertEqual(record["current"], self.cases["rate4"]["zip"])
        self.assertEqual(record["previous"], self.cases["rate3"]["zip"])
        self.assertEqual(len(record["cases"]), 2)
        for case in record["cases"]:
            self.assertEqual(set(case), {"goal", "turns"})
            self.assertEqual(len(case["turns"]), 3)
        evidence = record["evidence"]
        self.assertEqual(set(evidence), {"goal", "increase", "unchanged", "unknown"})
        self.assertEqual(
            evidence["goal"],
            "Did the supplier increase the rate, and should I request confirmation?",
        )
        paths = [case["turns"] for case in record["cases"]]
        paths.extend(evidence[key] for key in ("increase", "unchanged", "unknown"))
        for turns in paths:
            self.assertEqual(len(turns), 3)
            for i, turn in enumerate(turns):
                self.assertEqual(set(turn), {"action", "seen"})
                self.assertEqual(len(turn["seen"]), i)

    def test_expected_cases_and_public_fields(self):
        self.assertEqual(
            set(self.summary),
            {
                "description",
                "recorded_question",
                "recorded_plan",
                "investigations",
                "engine",
                "cell",
                "formula",
                "cases",
                "connector_run",
                "box_save",
                "oauth_save",
                "oauth_reopen",
            },
        )
        self.assertEqual(
            set(self.cases), {"missing", "rate3", "rate4", "fresh", "replay"}
        )
        for key, sample in self.cases.items():
            self.assertEqual(
                set(sample),
                {
                    "saved",
                    "opened",
                    "refreshed",
                    "source",
                    "status",
                    "files",
                    "zip",
                    "observed",
                },
            )
            files = package(sample["source"], fresh=key == "fresh")
            self.assertEqual(sample["files"], hashes(files))
            saved = 30 if key == "fresh" else 20
            self.assertEqual((sample["saved"], sample["opened"]), (saved, str(saved)))
        self.assertEqual(self.cases["missing"]["status"], "BLOCKED_MISSING_SOURCE")
        self.assertIsNone(self.cases["missing"]["refreshed"])
        self.assertIsNone(self.cases["missing"]["zip"])
        self.assertEqual(self.cases["fresh"]["refreshed"], "30")
        self.assertIsNone(self.cases["fresh"]["zip"])

    def test_separate_connector_run_matches_only_the_published_rate4_package(self):
        record = self.summary["connector_run"]
        self.assertEqual(
            record,
            {
                "recorded": "2026-12-30T12:10:26.036620+00:00",
                "provider": "Box",
                "version_pinned_downloads": 10,
                "workers": 5,
                "calc_profiles": 9,
                "worker_box_grants": 0,
                "worker_internet": False,
                "rate4_zip": self.cases["rate4"]["zip"],
                "currentness_at_check": "CURRENT",
                "recipient": "REFRESH REQUIRED",
            },
        )

    def test_private_box_save_summary_exposes_only_recorded_checks_and_hashes(self):
        self.assertEqual(
            self.summary["box_save"],
            {
                "recorded": "2026-12-30T15:46:27.094419+00:00",
                "originals_unchanged": True,
                "private_folder": True,
                "readback_sha256": {
                    "Fornivo-refresh-required.zip": self.cases["rate4"]["zip"],
                    "Recipient instructions.txt": "2b167378cb25d279769c7d87cb3012e5ecc0fdf9ef38835d5ddd0bd5ec5e7970",
                    "Verification.json": "70c7e1b92342dcb8e3ce9c549e4c50d3a4b31ee44b6c1e78896488e1df92bea4",
                },
            },
        )

    def test_direct_save_confirms_metadata_for_the_same_three_public_payloads(self):
        self.assertEqual(
            self.summary["oauth_save"],
            {
                "recorded": "2026-12-30T18:46:56.317699+00:00",
                "private_folder": True,
                "originals_unchanged": True,
                "token_revoked": True,
                "confirmed_by_box": ["version", "size", "sha1"],
                "payload_sha256": self.summary["box_save"]["readback_sha256"],
            },
        )

    def test_reopen_exposes_only_two_public_digests_and_the_recorded_outcome(self):
        saved = self.summary["oauth_save"]["payload_sha256"]
        self.assertEqual(
            self.summary["oauth_reopen"],
            {
                "recorded": "2026-12-31",
                "versions_matched": True,
                "token_revoked": True,
                "new_calculation": False,
                "download_sha256": {
                    "Fornivo-refresh-required.zip": digest(
                        self.downloads["/example.zip"][1]
                    ),
                    "Verification.json": saved["Verification.json"],
                },
            },
        )

    def test_both_archives_and_offline_replay(self):
        self.assertEqual(set(self.downloads), {"/demo/rate3.zip", "/example.zip"})
        for key, path, result in (
            ("rate3", "/demo/rate3.zip", "30"),
            ("replay", "/demo/rate3.zip", "30"),
            ("rate4", "/example.zip", "40"),
        ):
            sample = self.cases[key]
            self.assertEqual(sample["status"], "REFRESH_REQUIRED")
            self.assertEqual(sample["refreshed"], result)
            self.assertEqual(sample["zip"], digest(self.downloads[path][1]))
        self.assertLess(
            self.cases["rate4"]["observed"], self.cases["replay"]["observed"]
        )

    def test_matching_quote_is_a_separate_local_receipt_for_the_fly_control(self):
        summary = json.dumps(self.summary).encode()
        raw = Path("fornivo/web/matched.json").read_bytes()
        quote = matched_archive(summary, raw)
        self.assertNotEqual(quote, self.downloads["/demo/rate3.zip"][1])
        self.assertIsNone(self.cases["fresh"]["zip"])
        for key in (
            "report_sha256",
            "source_sha256",
            "zip_sha256",
            "cells",
            "result",
            "missing_source",
        ):
            with self.subTest(key=key), self.assertRaises(Blocked):
                matched_archive(
                    summary, json.dumps({**json.loads(raw), key: "changed"}).encode()
                )

    def test_substituted_replay_cannot_be_served(self):
        self.cases["replay"]["zip"] = self.cases["rate4"]["zip"]
        with self.assertRaises(Blocked):
            sample_archives(json.dumps(self.summary).encode())
