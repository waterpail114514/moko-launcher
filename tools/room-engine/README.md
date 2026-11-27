# Moko room engine adapter

An AGPL-3.0-only Windows process adapter, built from `main.cpp` with Visual C++ and the static runtime. It uses only Win32 and the C++ standard library. No additional installed runtime or service is required.

Terracotta 0.4.2 unconditionally launches its embedded EasyTier v2.5.0-terracotta.2 with `--p2p-only`. Moko preserves the verified upstream download and changes only each room's temporary extracted engine entry: the original executable becomes `easytier-core.original.exe`, and this small adapter takes its original filename. All network identities, encryption, port restrictions, discovery nodes and RPC parameters are forwarded.

When Moko sets `MOKO_ALLOW_ROOM_RELAY=1`, the adapter replaces `--p2p-only` with `--p2p-only=false`. EasyTier can then use its normal encrypted relay route while continuing to attempt direct connections. The adapter preserves exit status and uses a Windows Job Object to terminate the original engine if Terracotta kills the adapter. It never changes other launchers or the managed upstream package.

Build from the project root:

```powershell
powershell.exe -NoProfile -File scripts/build-room-engine.ps1
```

The x64 output is `assets/runtime/moko-room-engine-win-x64.exe` (137,216 bytes in the verified build). The build requires Visual C++ 2022 build tools. Source code, flags and output are included in the normal client project; this is a client transport component.

Upstream sources: [Terracotta 0.4.2 room arguments](https://github.com/burningtnt/Terracotta/blob/v0.4.2/src/controller/rooms/scaffolding/room.rs), [EasyTier 2.5.0 options](https://github.com/EasyTier/EasyTier/blob/v2.5.0/easytier/src/core.rs). Upstream executables remain unmodified. The existing version, source and license references are recorded in `docs/multiplayer.md`.
