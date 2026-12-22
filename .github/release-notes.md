## Which file do I need?

| System | File |
| --- | --- |
| macOS (Apple silicon and Intel) | `.dmg` |
| Windows | `-setup.exe` (or `.msi` for managed installs) |
| Debian, Ubuntu | `.deb` |
| Fedora, openSUSE | `.rpm` |
| Other Linux | `.AppImage` (make it executable, then run it) |

Windows and Linux files are for 64-bit Intel/AMD machines.

## First launch

These builds are not signed by a registered developer, so the system warns the first time.

- **macOS:** open the app once and dismiss the warning, then go to System Settings → Privacy & Security and choose **Open Anyway**.
- **Windows:** on the SmartScreen notice choose **More info → Run anyway**.

`SHA256SUMS.txt` lists the checksum of every file.
