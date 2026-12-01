#!/usr/bin/env python3
"""Switch accepted 1.2.0 to 1.3.0 and fence the old writer before enabling new writes."""
from importlib import import_module
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
from ci_image_load_120 import require_snapshot

engine = import_module("release-100-update")
previous = import_module("release-120-update")

SCRIPT = Path(__file__).absolute()
UPDATE = engine.Update(
    run="f130d01a", version="1.3.0", series="130",
    pin_name="32-release-130.conf", script_name=SCRIPT.name,
    base_run="f120n27a", base_revision="27f2faffef20298a74e0fb5e338f4a699fb26cd7",
    base_image="sha256:1ce8c71d5144b3e4507b76cabc9190acf3ff76dc3b69db5c6630aeadf1f9599e",
    base_version="1.2.0", base_ci_run=45953181173, base_pin="31-release-120.conf",
    inherited_dropins=("29-release-100-update.conf", "30-release-110.conf", "31-release-120.conf"),
    block_old_writer_after_open=True, adds_workspace=True,
)
ACCEPTED_120_CI = {
    "ciRunId": 45953181173,
    "ciArtifactId": 15178160952,
    "ciArtifactBytes": 317165946,
    "ciArtifactSha256": "sha256:d9ff859858140ac14114353d5e7dae03d22cc31f6acc36d92eca4416b91966be",
    "gzipBytes": 315231471,
    "gzipSha256": "718e88071425f55e6a7f0153727ea0eb2c63a444c6b01b6559a0a4bb72100a4b",
    "sourceArchiveSha256": "bbbe30c80f42748a3377b7f91a957500a92c9c233e0a52f38b5143d0f7e1a72d",
    "sourceManifestSha256": "bb0ca2456d60c9e47113ad6087b057cc880060461472d9948d3ac6ebc023d79e",
    "snapshotCommitted": "sha256:fb870f290e2ae11385bdc2da26c476dd51255e3e45297846a01afd926598e21f"
}
ACCEPTED_120_BACKUPS = {
    "baselineBackupSha256": "f2c0ca7379e7526f729909dc1c550e0bd652d2ff724506d77a5293b0603ba4f5",
    "frozenBackupSha256": "91a9093ef43fab9c0aff62d55f7d58a7c07ed57ef4e52fae5953c0a1fe024737"
}
ACCEPTED_120_CONTAINER = "a3ad209067d7a864ea508da043993241fab73e59ae83b98281f4528f68a272ca"


def baseline():
    """Bind the 1.2.0 proof on top of the previously accepted boot chain."""
    prior, _, conditions, gate_files = previous.baseline()
    base = engine.STATE / f"release120-{UPDATE.base_run}"
    build = engine.STATE / f"build120-{UPDATE.base_revision}"
    engine.private(base, directory=True)
    engine.private(build, directory=True)
    provenance = engine.verified_receipt(build, UPDATE.base_revision, UPDATE.base_image)
    engine.check(engine.includes(provenance, ACCEPTED_120_CI))
    source = build / "source"
    engine.check(engine.read(source / "package.json").get("version") == UPDATE.base_version)
    require_snapshot(UPDATE.base_image, provenance["snapshotCommitted"])

    reviewed_path = base / "reviewed-release.json"
    frozen_path = base / "frozen-verified.json"
    activation_path = base / "activation-authorized.json"
    gate, frozen, activation, accepted = [engine.read(path) for path in (
        reviewed_path, frozen_path, activation_path, base / "accepted.json",
    )]
    engine.check(engine.includes(gate, {
        **engine.identity(UPDATE.base_revision, UPDATE.base_image, UPDATE.base_run, UPDATE.base_version),
        **provenance, "previousRevision": previous.UPDATE.base_revision, "previousImage": previous.UPDATE.base_image,
        "previousRun": previous.UPDATE.base_run, "previousVersion": previous.UPDATE.base_version, "restored": True,
        "baselineRestorePrefix": previous.UPDATE.restore_prefix(),
    }))
    previous.previous.proof_inventory(gate, "baseline")
    previous.previous.proof_inventory(frozen, "frozen")
    engine.check(engine.includes(frozen, {
        **gate, **ACCEPTED_120_BACKUPS, "status": "frozen-verified", "inventoryUnchanged": True,
        "emailAccountsEnabled": False,
    }))
    engine.check(engine.includes(accepted, {
        **frozen, "status": "accepted", "yandexOAuthStartVerified": True, "container": ACCEPTED_120_CONTAINER,
    }))
    engine.check(engine.includes(activation, {**accepted, "status": "activation-authorized"})
                 and activation.keys() == accepted.keys())
    engine.check(all(engine.hex_digest(accepted.get(name)) for name in ("oldContainer", "frozenContainer")))

    pin = engine.DROPINS / UPDATE.base_pin
    engine.private(pin)
    prefix = f"/usr/bin/python3 -B {source / 'deploy/release-120-update.py'} --boot-gate "
    suffix = f" {UPDATE.base_revision} {UPDATE.base_image}"
    commands = [line.removeprefix("ExecCondition=") for line in pin.read_text(encoding="utf-8").splitlines()
                if line.startswith("ExecCondition=/usr/bin/python3 ")]
    engine.check(len(commands) == 1 and re.fullmatch(re.escape(prefix) + previous.previous.BOOT_PATTERN + re.escape(suffix), commands[0]))
    boot_command = commands[0]
    engine.check_config(base, UPDATE.base_pin, UPDATE.base_revision, UPDATE.base_image, UPDATE.base_run,
                        boot_command=boot_command)
    return base, source, conditions + [f"/usr/bin/test -f {reviewed_path}", boot_command], (
        *gate_files, prior / "accepted.json", prior / "image.override.yml", reviewed_path, frozen_path, activation_path,
    )


def boot_gate(expected_boot, revision, image):
    return engine.boot_gate(expected_boot, revision, image, update=UPDATE)


def main():
    engine.main(update=UPDATE, script=SCRIPT, baseline_gate=baseline, snapshot_check=require_snapshot)


if __name__ == "__main__":
    engine.cli(update=UPDATE, script=SCRIPT, baseline_gate=baseline, snapshot_check=require_snapshot)
