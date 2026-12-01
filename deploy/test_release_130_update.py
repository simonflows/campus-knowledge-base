"""Use the existing systemd/OCI fault harness to exercise schema-changing cutovers."""
from dataclasses import replace
from importlib import import_module
import json
import unittest
from unittest.mock import patch
import test_release_120_update as prior_tests


class WorkspaceCutoverTests(unittest.TestCase):
    def setUp(self):
        case = self.case = prior_tests.Cutover120Tests()
        self.addCleanup(case.doCleanups)
        case.setUp()
        self.fixture = case.wire()
        # The harness has a synthetic accepted predecessor, container and unit.
        # The new feature path uses exactly the migration options of v1.3.0.
        actual = import_module("release-130-update").UPDATE
        self.assertTrue(actual.adds_workspace and actual.block_old_writer_after_open)
        self.assertEqual((actual.version, actual.base_version), ("1.3.0", "1.2.0"))
        self.update = replace(case.release.UPDATE, adds_workspace=actual.adds_workspace)
        self.enterContext(patch.object(case.release, "UPDATE", self.update))
        self.enterContext(patch.object(case.app, "run", self.run_command))
        self.calls = []
        self.failure = None

    def run_command(self, args, **kwargs):
        for marker in ["--new-editor-workspace", "scripts/verify-workspace-storage.ts", "scripts/check-empty-workspace.ts"]:
            if marker in args:
                self.calls.append(marker)
                self.assertFalse(self.fixture.running and not self.fixture.frozen)
                self.assertFalse(self.case.fence.exists())
                if self.failure == marker:
                    raise RuntimeError("synthetic migration/probe rejection")
                return ""
        if "scripts/database-backup.ts" in args and "/backup/frozen.json" in args:
            action = next(op for op in ("snapshot", "verify", "restore") if op in args)
            self.calls.append("expanded-" + action)
            if action == "restore":
                self.assertEqual(args[-1], "qa095-120-f120n27a-new-")
                args = [*args[:-1], self.update.restore_prefix()]
            response = json.loads(self.case.run_command(args, **kwargs))
            if action == "snapshot":
                path = self.fixture.work / "frozen.json"
                archive = json.loads(path.read_text())
                archive["version"] = 2
                archive["tables"].append({"name": "editor-workspace", "sha256": "a" * 64, "count": 0, "items": []})
                path.write_text(json.dumps(archive))
                response["tables"] += 1
                response["tableCounts"]["editor-workspace"] = 0
            return json.dumps(response)
        return self.case.run_command(args, **kwargs)

    def test_expansion_verifies_both_archives_and_real_storage_before_writes(self):
        self.case.release.main()
        proof = json.loads(self.fixture.accepted.read_text())
        self.assertTrue(proof["workspaceRestored"])
        self.assertEqual((len(proof["baselineTableCounts"]), len(proof["frozenTableCounts"])), (11, 12))
        self.assertEqual(self.calls, ["--new-editor-workspace", "expanded-snapshot", "expanded-verify", "expanded-restore", "scripts/verify-workspace-storage.ts", "scripts/check-empty-workspace.ts"])
        self.assertIn('CAMPUS_EDITOR_WORKSPACE_ENABLED: "true"', (self.fixture.work / "image.override.yml").read_text())
        self.assertIn('CAMPUS_DISTRIBUTION_AI_ENABLED: "true"', (self.fixture.work / "image.override.yml").read_text())
        self.assertIn('CAMPUS_DISTRIBUTION_AI_ENABLED: "false"', self.update.override(self.update.base_image, "no", True))

    def test_failed_migration_can_reopen_the_previous_writer(self):
        self.failure = "--new-editor-workspace"
        with self.assertRaises(RuntimeError):
            self.case.release.main()
        self.assertFalse(self.case.fence.exists())
        self.assertEqual(self.case.old_starts, 1)

    def test_failed_provider_probe_blocks_opening_new_writes(self):
        self.failure = "scripts/verify-workspace-storage.ts"
        with self.assertRaises(RuntimeError):
            self.case.release.main()
        self.assertFalse(self.case.fence.exists())
        self.assertEqual(self.case.old_starts, 1)

    def test_failed_activation_after_fence_never_reopens_old_writer(self):
        self.fixture.fault = "open-start"
        with self.assertRaises(RuntimeError):
            self.case.release.main()
        self.case.assert_maintenance(self.fixture)

    def test_existing_transient_row_or_missing_ttl_keeps_the_fence_closed(self):
        self.failure = "scripts/check-empty-workspace.ts"
        with self.assertRaises(RuntimeError):
            self.case.release.main()
        self.assertFalse(self.case.fence.exists())
        self.assertEqual(self.case.old_starts, 1)
