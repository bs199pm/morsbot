# Morsbot

A community bot for Pulchra, an experimental communication platform. It provides community management, moderation, music, and AI replies using a model you supply.

**Experimental software. Use at your own risk.** Expect bugs, breaking changes, and possible data loss. Security and reliability are not guaranteed.

## Desktop installation and updates

On an Apple silicon Mac, open the DMG, drag **Morsbot** onto **Applications**, then launch it from Applications.

On Ubuntu, Debian or Linux Mint (x86-64), open the downloaded `.deb` in your package installer, then open Morsbot from the applications menu. The first launch creates a per-user app copy for signed updates. Other x86-64 Linux distributions can use the portable AppImage: make it executable and open it from your desktop session. The host needs an unlocked desktop keyring and systemd-logind. Local AI replies use Vulkan and require a supported GPU.

The Windows, Linux and Apple silicon updaters require Morsbot's ML-DSA-65 signature and check the downloaded package against its signed SHA-512 digest. On macOS, Sparkle also verifies its Ed25519 signature before installation. Install the first updater-enabled version from a trusted source.

Back up both encrypted files in `%LOCALAPPDATA%\MorsbotRelease`. The post-quantum key is `update-ml-dsa-65.pk8` and Sparkle's key is `update-key.pk8`. Save their passphrase separately in a password manager. Run `./scripts/sign-macos.ps1 -CopyBackupPassphrase` to copy it. Local releases use the Windows credential cache for unattended signing.

To sign on another machine, copy both encrypted keys there, set `MORSBOT_SIGNING_DIRECTORY` to its folder and supply `MORSBOT_UPDATE_PASSPHRASE` through your secret manager. Keep using the same keys so existing installations can verify the next release.
