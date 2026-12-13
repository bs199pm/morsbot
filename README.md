# Morsbot

A community bot for Pulchra, an experimental communication platform. It provides community management, moderation, music, and AI replies using a model you supply.

**Experimental software. Use at your own risk.** Expect bugs, breaking changes, and possible data loss. Security and reliability are not guaranteed.

## Desktop update signing

On Linux x86-64, save the AppImage in a directory you own, make it executable with `chmod +x`, and open it in a desktop session with an unlocked keyring and systemd-logind. Local AI replies use the bundled Vulkan runtime and require a supported GPU.

The Windows, Linux and Apple silicon updaters require Morsbot's ML-DSA-65 signature and check the downloaded package against its signed SHA-512 digest. On macOS, Sparkle also verifies its Ed25519 signature before installation. Install the first updater-enabled version from a trusted source.

Back up both encrypted files in `%LOCALAPPDATA%\MorsbotRelease`. The post-quantum key is `update-ml-dsa-65.pk8` and Sparkle's key is `update-key.pk8`. Save their passphrase separately in a password manager. Run `./scripts/sign-macos.ps1 -CopyBackupPassphrase` to copy it. Local releases use the Windows credential cache for unattended signing.

To sign on another machine, copy both encrypted keys there, set `MORSBOT_SIGNING_DIRECTORY` to its folder and supply `MORSBOT_UPDATE_PASSPHRASE` through your secret manager. Keep using the same keys so existing installations can verify the next release.
