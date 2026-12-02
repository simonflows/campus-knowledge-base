#!/usr/bin/env python3
"""Switch accepted Canon 1.3.0 to 1.5.0 after restoring two 12-table backups."""
from importlib import import_module
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
from ci_image_load_120 import require_snapshot

engine = import_module("release-100-update")
previous = import_module("release-130-update")
BOOT_PATTERN = import_module("release-110-update").BOOT_PATTERN

SCRIPT = Path(__file__).absolute()
UPDATE = engine.Update(
    run="f150d03a", version="1.5.0", series="150",
    pin_name="33-release-150.conf", script_name=SCRIPT.name,
    base_run=previous.UPDATE.run, base_revision="a48dbebdb0290b76f9713884025604cee54d303c",
    base_image="sha256:c29c3c74fc230e26c5bf0354492528c8c1d1ead8d0f25d655638ffe5e7b2ce60",
    base_version=previous.UPDATE.version, base_ci_run=46730850901, base_pin=previous.UPDATE.pin_name,
    inherited_dropins=(*previous.UPDATE.inherited_dropins, previous.UPDATE.pin_name),
    block_old_writer_after_open=True, existing_workspace=True,
)
ACCEPTED_130_CI = {
    "ciRunId": UPDATE.base_ci_run,
    "ciArtifactId": 15533358649,
    "ciArtifactBytes": 350313631,
    "ciArtifactSha256": "sha256:f5e4d9f35ca87ba364302ad38a47979f1067221a57a434a4c8c6908dc7f801fe",
    "gzipBytes": 348210247,
    "gzipSha256": "221cea6b410d02cbe8f6aed8f67ddeba1c9014eef198e3b765dc93dfd0839e94",
    "sourceArchiveSha256": "98394213243e0f6d58f3c4b5450fa7acc43cbfc2cbfe42cffeadab8455eb572a",
    "sourceManifestSha256": "63729de9b00deef2518e2edff61ead0ec3216eeefd5a559cee528592753c5433",
    "snapshotCommitted": "sha256:5c9f9b09bdc06b0a8b95d4e678466457e752bbc9dce96a539145e8e2db3a9d63",
}
ACCEPTED_130_BACKUPS = {
    "baselineBackupSha256": "06ee88f7cca998f528656cbff18a7ba56d43812e26483139f33bd6e344bf56b8",
    "frozenBackupSha256": "226fa28a08da80d382d74cdb4fad07dc28b485d8072351b793f30d45fbd51c69",
}
ACCEPTED_130_CONTAINER = "1836f5e8af8c76048c10e62295d006f398df3e15981926f5d28ae545ef8d66e9"


def proof_counts(proof, field, tables):
    counts = proof.get(field)
    engine.check(isinstance(counts, dict) and counts.keys() == tables)
    engine.check(all(type(count) is int and count >= 0 for count in counts.values()))
    return counts


def baseline():
    """Verify the accepted 1.3.0 release and its inherited boot conditions."""
    prior, _, conditions, gate_files = previous.baseline()
    base = previous.UPDATE.work(engine.STATE)
    build = previous.UPDATE.build(engine.STATE, UPDATE.base_revision)
    engine.private(base, directory=True)
    engine.private(build, directory=True)
    provenance = engine.verified_receipt(build, UPDATE.base_revision, UPDATE.base_image)
    engine.check(engine.includes(provenance, ACCEPTED_130_CI))
    source = build / "source"
    engine.check(engine.read(source / "package.json").get("version") == UPDATE.base_version)
    require_snapshot(UPDATE.base_image, provenance["snapshotCommitted"])

    reviewed_path = base / "reviewed-release.json"
    frozen_path = base / "frozen-verified.json"
    activation_path = base / "activation-authorized.json"
    fence_path = previous.UPDATE.writer_fence(base)
    gate, frozen, activation, accepted, fence = [engine.read(path) for path in (
        reviewed_path, frozen_path, activation_path, base / "accepted.json", fence_path,
    )]
    identity = engine.identity(UPDATE.base_revision, UPDATE.base_image, UPDATE.base_run, UPDATE.base_version)
    engine.check(engine.includes(gate, {
        **identity, **provenance, "previousRevision": previous.UPDATE.base_revision,
        "previousImage": previous.UPDATE.base_image, "previousRun": previous.UPDATE.base_run,
        "previousVersion": previous.UPDATE.base_version, "restored": True,
        "baselineRestorePrefix": previous.UPDATE.restore_prefix(),
    }))
    proof_counts(gate, "baselineTableCounts", engine.TABLES)
    counts = proof_counts(frozen, "frozenTableCounts", engine.TABLES | {engine.WORKSPACE_TABLE})
    # This count is from the historic acceptance, before the 1.3.0 writer opened.
    engine.check(counts[engine.WORKSPACE_TABLE] == 0)
    engine.check(engine.includes(frozen, {
        **gate, **ACCEPTED_130_BACKUPS, "status": "frozen-verified", "inventoryUnchanged": True,
        "emailAccountsEnabled": False, "workspaceRestored": True,
        "workspaceRestorePrefix": previous.UPDATE.frozen_restore_prefix(),
    }))
    engine.check(engine.includes(accepted, {
        **frozen, "status": "accepted", "yandexOAuthStartVerified": True, "container": ACCEPTED_130_CONTAINER,
    }))
    engine.check(engine.includes(activation, {**accepted, "status": "activation-authorized"})
                 and activation.keys() == accepted.keys())
    engine.check(fence == {**identity, "status": "new-writer-allowed"})
    engine.check(all(engine.hex_digest(accepted.get(name)) for name in ("oldContainer", "frozenContainer")))

    pin = engine.DROPINS / UPDATE.base_pin
    engine.private(pin)
    prefix = f"/usr/bin/python3 -B {source / 'deploy/release-130-update.py'} --boot-gate "
    suffix = f" {UPDATE.base_revision} {UPDATE.base_image}"
    commands = [line.removeprefix("ExecCondition=") for line in pin.read_text(encoding="utf-8").splitlines()
                if line.startswith("ExecCondition=/usr/bin/python3 ")]
    engine.check(len(commands) == 1 and re.fullmatch(re.escape(prefix) + BOOT_PATTERN + re.escape(suffix), commands[0]))
    boot_command = commands[0]
    engine.check_config(base, UPDATE.base_pin, UPDATE.base_revision, UPDATE.base_image, UPDATE.base_run,
                        boot_command=boot_command, workspace=True)
    return base, source, conditions + [f"/usr/bin/test -f {reviewed_path}", boot_command], (
        *gate_files, prior / "accepted.json", prior / "image.override.yml",
        reviewed_path, frozen_path, activation_path, fence_path,
    )


def boot_gate(expected_boot, revision, image):
    return engine.boot_gate(expected_boot, revision, image, update=UPDATE)


def main():
    engine.main(update=UPDATE, script=SCRIPT, baseline_gate=baseline, snapshot_check=require_snapshot)


if __name__ == "__main__":
    engine.cli(update=UPDATE, script=SCRIPT, baseline_gate=baseline, snapshot_check=require_snapshot)
