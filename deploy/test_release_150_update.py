"""Offline checks for a cutover with a populated private workspace."""
from dataclasses import replace
from importlib import import_module
import json
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

import test_release_100_update as legacy
import test_release_120_update as prior_tests


def workspace_row(owner, key, *, expiry=None, content="retained"):
    row = {"ownerId": {"S": owner}, "key": {"S": key}, "content": {"S": content}}
    if expiry is not None:
        row["expiresAt"] = {"N": str(expiry)}
    return row


class WorkspaceInventoryTests(unittest.TestCase):
    def setUp(self):
        self.engine = legacy.load_update()
        self.enterContext(patch.object(self.engine, "private"))
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.active = workspace_row("author-one", "revision#one#1")
        self.same_key = workspace_row("author-two", "revision#one#1")
        self.elapsed = workspace_row("!editor-workspace", "day#one", expiry=1795658430)
        self.tombstone = workspace_row("author-one", "deleted#two")

    def inventory(self, label, rows, timestamp):
        path = self.directory / f"{label}.json"
        tables = [{"name": name, "count": 0, "items": [], "sha256": "a" * 64, "schema": {}}
                  for name in sorted(self.engine.TABLES)]
        tables.append({"name": "editor-workspace", "count": len(rows), "items": rows, "sha256": "a" * 64,
                       "schema": {"keys": ["ownerId", "key"]}})
        legacy.save(path, {"version": 2, "scope": "current", "createdAt": timestamp,
                           "sourceSha256": "b" * 64, "sha256": "c" * 64, "tables": tables})
        report = {"sha256": "c" * 64, "tableCounts": {row["name"]: row["count"] for row in tables}}
        return self.engine.inventory(path, report, existing_workspace=True)

    def test_retains_compound_keys_and_allows_only_elapsed_expiry(self):
        earlier, later = legacy.TIMES
        before = self.inventory("before", [self.active, self.same_key, self.elapsed, self.tombstone], earlier)
        after = self.inventory("after", [self.active, self.same_key, self.tombstone], later)
        self.engine.verify_unchanged(before, after)
        for rows in ([self.active, self.tombstone], [self.active, self.same_key],
                     [self.active, self.same_key, self.tombstone, workspace_row("author-one", "head#new")],
                     [workspace_row("author-one", "revision#one#1", content="changed"), self.same_key, self.tombstone]):
            with self.subTest(rows=rows), self.assertRaises(RuntimeError):
                self.engine.verify_unchanged(before, self.inventory("changed", rows, later))


class WorkspaceUpgradeTests(unittest.TestCase):
    def setUp(self):
        case = self.case = prior_tests.Cutover120Tests()
        self.addCleanup(case.doCleanups)
        case.setUp()
        self.fixture = case.wire()
        self.baseline = case.release.baseline()
        base, _, _, _ = self.baseline
        release = import_module("release-150-update")
        self.assertEqual((release.UPDATE.version, release.UPDATE.base_version), ("1.5.0", "1.3.0"))
        self.assertFalse(release.UPDATE.adds_workspace)
        self.assertTrue(release.UPDATE.existing_workspace and release.UPDATE.block_old_writer_after_open)
        self.update = replace(case.release.UPDATE, existing_workspace=release.UPDATE.existing_workspace)
        prior_override = case.app.override_content(self.update.base_image, self.update.base_run,
                                                   "unless-stopped", False, workspace=True)
        self.fixture.override(base / "image.override.yml", prior_override)
        case.prior_bytes[base / "image.override.yml"] = prior_override.encode()
        self.enterContext(patch.object(case.release, "UPDATE", self.update))
        self.enterContext(patch.object(case.app, "run", self.run_command))
        self.ttl_probes = []
        self.restores = []
        self.provider_checked = False
        self.drop_live_workspace_row = False
        self.fail_frozen_restore = False

    def cutover(self):
        self.case.app.main(update=self.update, script=self.case.release.SCRIPT,
                           baseline_gate=lambda: self.baseline, snapshot_check=self.case.require_snapshot)

    def run_command(self, args, **kwargs):
        self.assertNotIn("--new-editor-workspace", args)
        self.assertNotIn("scripts/check-empty-workspace.ts", args)
        if "DescribeTimeToLiveCommand" in args[-1]:
            self.assertIn('"editor-workspace"', args[-1])
            self.ttl_probes.append(args[-3])
        if "scripts/verify-workspace-storage.ts" in args:
            self.assertEqual(args[-1], self.update.frozen_restore_prefix())
            self.assertFalse(self.case.fence.exists())
            self.provider_checked = True
            return ""
        if "scripts/database-backup.ts" not in args:
            return self.case.run_command(args, **kwargs)

        frozen = "/backup/frozen.json" in args
        action = next(op for op in ("snapshot", "verify", "restore") if op in args)
        if action == "restore":
            prefix = self.update.frozen_restore_prefix() if frozen else self.update.restore_prefix()
            self.assertEqual(args[-2:], ["--prefix", prefix])
            self.restores.append(prefix)
            if frozen and self.fail_frozen_restore:
                raise RuntimeError("synthetic frozen restore failure")
            args = [*args[:-1], self.update.restore_prefix()]
        report = json.loads(self.case.run_command(args, **kwargs))
        if action == "snapshot":
            path = self.fixture.work / ("frozen.json" if frozen else "before.json")
            archive = json.loads(path.read_text())
            rows = [workspace_row("one", "head#one"), workspace_row("two", "deleted#one")]
            if not frozen:
                rows.append(workspace_row("!editor-workspace", "day#one", expiry=1795658430))
            elif self.drop_live_workspace_row:
                rows.pop()
            archive["version"] = 2
            archive["tables"].append({"name": "editor-workspace", "sha256": "a" * 64, "count": len(rows),
                                      "items": rows, "schema": {"keys": ["ownerId", "key"]}})
            legacy.save(path, archive)
            report["tables"] += 1
            report["entries"] += len(rows)
            report["tableCounts"]["editor-workspace"] = len(rows)
        return json.dumps(report)

    def test_existing_rows_and_two_restores_are_verified_before_writes(self):
        self.cutover()
        proof = json.loads(self.fixture.accepted.read_text())
        self.assertEqual((len(proof["baselineTableCounts"]), len(proof["frozenTableCounts"])), (12, 12))
        self.assertEqual((proof["baselineTableCounts"]["editor-workspace"],
                          proof["frozenTableCounts"]["editor-workspace"]), (3, 2))
        self.assertTrue(proof["workspaceRestored"] and proof["inventoryUnchanged"] and self.provider_checked)
        self.assertEqual(self.restores, [self.update.restore_prefix(), self.update.frozen_restore_prefix()])
        self.assertEqual(len(self.ttl_probes), 2)
        self.assertIn('CAMPUS_EDITOR_WORKSPACE_ENABLED: "true"', (self.fixture.work / "image.override.yml").read_text())
        self.case.assert_prior_unchanged()

    def test_lost_permanent_row_reopens_only_the_previous_writer(self):
        self.drop_live_workspace_row = True
        with self.assertRaises(RuntimeError):
            self.cutover()
        self.assert_rolled_back()

    def test_frozen_restore_failure_reopens_only_the_previous_writer(self):
        self.fail_frozen_restore = True
        with self.assertRaises(RuntimeError):
            self.cutover()
        self.assert_rolled_back()

    def assert_rolled_back(self):
        self.assertEqual((self.case.old_starts, self.fixture.writer_starts), (1, 0))
        self.assertTrue(self.fixture.running and (self.fixture.work / "rollback.json").exists())
        self.assertFalse(self.fixture.pin.exists() or self.case.fence.exists())
        self.case.assert_prior_unchanged()

    def test_failed_activation_after_fence_never_reopens_the_previous_writer(self):
        self.fixture.fault = "open-start"
        with self.assertRaises(RuntimeError):
            self.cutover()
        self.case.assert_maintenance(self.fixture)
