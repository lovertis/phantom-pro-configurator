# Ardor Phantom PRO V2 Wireless — protocol research notes

These notes are based on static inspection of the user-provided `Phantom_PRO_V2_wireless.zip`. The executable was not launched and no HID commands were sent to hardware.

## Device identity from Config.ini

The driver's `[Option]` section contains base64-encoded identifiers:

- `VID=QXJkb3IzNTU0` → `Ardor3554`
- `M_PID=QXJkb3JGNTJF` → `ArdorF52E`
- `D_PID=QXJkb3JGNTJE` → `ArdorF52D`
- `DriveName=Phantom_PRO_V2_wireless`

The `[Device1]` section contains:

- `DPIMaxGrade=6`
- `DPIRange=50,26000,50,0x00`
- `DPIGrade=400,800,1600,2400,3200,6400,6000,8000`
- `KeyDebounceTime=4`
- `Sensor=MzM5NQ==` → `3395`

Only the first six DPI values are active according to `DPIMaxGrade=6`. The trailing values are not imported.

## UI capabilities indicated by the bundled Russian language resource

The original driver exposes labels/options for:

- DPI stages and polling rate
- debounce time, lift-off distance, Motion Sync, Angle Snapping, Ripple Control
- button assignment and macro editing
- lighting mode, color, speed and brightness
- power-saving timeout and long-range mode
- receiver pairing, firmware/version display and mouse-pad calibration

These labels prove that the original software presents these settings; they do not prove a specific HID packet layout.

## Sensor capability header

The same official driver archive contains `driver_sensor.h`. Its static definitions list sensor families that the driver UI supports for several features:

- sensor mode selection: 3395, 3311, 3370, 3335
- lift-off calibration: 3395, 3370, 3399, 3335
- Ripple Control and FixLine: 3395, 3311, 3370, 3335
- Motion Sync: 3395
- mouse-pad calibration: 3395, 3370

The header also contains sensor-specific DPI lookup constants, including a PAW3395 entry family. This corroborates the driver configuration's `Sensor=3395` value and helps constrain future UI support. It still does not document USB/HID report IDs, packet fields, checksums, or write order, so it is not sufficient to implement hardware communication.

## Executable format

The bundled `Mouse Drive Beta.exe` is a 32-bit Windows PE executable with a CLR/.NET runtime header and an `mscoree.dll!_CorExeMain` entry point. Its manifest resources include Costura-packed native libraries, including `costura64.hidusb.dll` and `costura32.hidusb32.dll`. The x64 `HIDUsb.dll` was extracted from the embedded resource and confirmed as a 64-bit native DLL. `UsbFile.dll` and `UsbFile32.dll` are referenced by P/Invoke declarations but are not listed among the executable's embedded Costura resources.

## Native interface names found in executable strings

Static strings in `Mouse Drive Beta.exe` include names such as:

- `HidD_GetAttributes`, `HidD_SetFeature`
- `UsbServer_ReadConfig`, `UsbServer_ReadCurrentDPI`, `UsbServer_ReadReportRate`
- `UsbServer_WriteCommand`, `UsbServer_InitWriteCommand`, `UsbServer_SetCurrentConfig`
- `UsbServer_ReadBatteryLevel`, `UsbServer_ReadDPILed`
- `UsbServer_EnterDonglePair`, `UsbServer_SetLongRangeMode`

The x64 native `HIDUsb.dll` exports 180 named functions. These include `UsbFinder_FindHidDevicesByDeviceId`, `UsbServer_Start`, `UsbServer_ReadConfig`, `UsbServer_ReadCurrentDPI`, `UsbServer_ReadReportRate`, `UsbServer_SetCurrentConfig`, `UsbServer_WriteCommand`, and `UsbServer_InitWriteCommand`. This is stronger evidence than string references: the configuration API exists in the embedded native library. Export names alone still do not reveal the low-level HID report framing, checksums, or safe command sequence.

## Safety boundary

- Do not send guessed Feature Reports or Output Reports.
- Do not perform firmware-update, pairing, flash-write, or reset operations during protocol discovery.
- First recover the native function signatures and command serialization from static analysis, then validate read-only commands against a physical device.
- Implement settings writes only after the exact report format and persistence behavior are confirmed.

## Current implementation

The app currently enumerates HID devices and imports bounded profile values from a matching INI. It does not read or write device reports. This is intentional until the transport protocol is verified.

## Managed-driver metadata findings (2026-12-19)

The supplied `Mouse Drive Beta.exe` is a managed .NET assembly. Metadata inspection (type/field/member-reference and P/Invoke tables; no guessed HID packets) surfaced the following API vocabulary:

- `DriverLib.UsbCommandID` values: `EncryptionData=1`, `PCDriverStatus=2`, `DeviceOnLine=3`, `BatteryLevel=4`, `DongleEnterPair=5`, `GetPairState=6`, `WriteFlashData=7`, `ReadFlashData=8`, `ClearSetting=9`, `StatusChanged=10`, `SetDeviceVidPid=11`, `SetDeviceDescriptorString=12`, `EnterUsbUpdateMode=13`, `GetCurrentConfig=14`, `SetCurrentConfig=15`, `ReadCIDMID=16`, `EnterMTKMode=17`, `ReadVersionID=18`, `Set4KDongleRGB=20`, `Get4KDongleRGBValue=21`, `SetLongRangeMode=22`, `GetLongRangeMode=23`, `WriteKBCIdMID=240`, `ReadKBCIdMID=241`.
- The managed `DriverLib.UsbCommand` shape contains byte fields `ReportId`, `id`, `CommandStatus`, an integer `address`, and byte arrays `command` and `receivedData`.
- `DriverLib.MouseConfig` exposes fields for report rate, max/current DPI, X/Y spin-down, lift-off height, debounce, Motion Sync, sleep timing, linear correction, Ripple Control and power-saving options. `DPIConfig` exposes X/Y DPI, an extra DPI byte and a byte-array color field.
- The executable's embedded Costura resources include `costura64.hidusb.dll` and `costura32.hidusb32.dll`. The x64 DLL was extracted and validated as a PE32+ DLL. It imports Windows HID, SetupAPI, User32, Advapi32, OLEAUT32 and VC runtime libraries.
- The assembly's P/Invoke map assigns the main configuration functions to `HIDUsb.dll` (and its 32-bit counterpart). `UsbFile.dll` / `UsbFile32.dll` are used for firmware-file processing and feature-pair helpers; those libraries are not embedded in this EXE's manifest resource list.
- `DriverLib.UsbServer` exposes `Start(string inputPath, string outputPath, OnDataReceived)`, `ReadConfig()`, `ReadCurrentDPI()`, `ReadReportRate()`, and `SetCurrentConfig(int)`. The P/Invoke start call is `CS_UsbServer_Start(StringBuilder inputPath, StringBuilder outputPath, OnUsbDataReceived)`.
- The delegate metadata identifies `OnUsbDataReceived` as `void(IntPtr, int, IntPtr, int)`, and `OnDataReceived` as `void(UsbCommand)`. This indicates an asynchronous callback-driven server.
- The P/Invoke declaration for `CS_ProtocolDataParser` returns `void` and takes a managed byte array plus a native destination pointer. The managed `DataParser.ProtocolParser(byte[], ref FlashDataMap)` allocates `Marshal.SizeOf(FlashDataMap)`, calls the x64 or x86 native parser, then copies the destination back with `PtrToStructure`. It is not a parser for `UsbCommand`.
- The managed `UsbCommand` contains byte fields `ReportId`, `id`, `CommandStatus`, an integer `address`, and byte-array fields `command` and `receivedData`. The related `MouseConfig` and `DPIConfig` structures expose the settings listed above.

These results establish a native configuration API and callback shape. They **do not yet establish** the marshaled native layout for every array/structure, exact endpoint path selection, report lengths, checksum rules, or physical device compatibility. No device commands have been sent and no hardware writes are enabled.

### Implementation consequence

Next work should wrap the original vendor `HIDUsb.dll` read-only path, with strict architecture and file validation, and use `CS_ProtocolDataParser` for received reports. Before any write command, validate descriptor selection, callback lifetime, parser output, and read-only config results against the exact physical Phantom PRO V2. Keep firmware update, pairing, flash writes, and reset commands out of scope.

## Read-only report capture added to the configurator

The desktop app now offers a bounded input-report capture for the known candidate IDs only (VID `3554`, PID `F52E` or `F52D`). It selects a vendor interface with Usage Page `FF03` or `FF05`, reads incoming HID reports for a user-requested three-second window, caps the buffer at 256 reports of up to 1,024 bytes each, and can export the report bytes as a local JSON file. No Output Reports, Feature Reports or write calls are issued.

This is a diagnostic aid, not proof that the captured interface is the device-settings transport. Some vendor interfaces may not emit reports during ordinary mouse movement; a zero-report capture is an informative outcome, not a reason to send guessed commands. The exported sample may contain movement/button activity and is intentionally only created by explicit user action.

## Additional x64 native disassembly findings

Static disassembly of the extracted `HIDUsb.dll` (PE32+, image base `0x180000000`) confirms several managed exports are thin jump thunks into vendor implementations:

- `CS_ProtocolDataParser` jumps to `ProtocolDataParser` (RVA `0x59A0`). The function takes two pointer-sized arguments under the Windows x64 ABI: an input buffer pointer and a destination configuration pointer. It calls `MouseConfigParser` and then reads fixed offsets from the input buffer while filling fields in the destination object. The parser has no explicit input-length argument in this native entry point, so it must not be called until the callback's data length and the complete expected structure layout are known.
- `CS_UsbServer_ReadConfig` is exported at RVA `0xE320` and jumps to the native implementation at `0xE210`. That implementation creates a vendor-internal command envelope containing operation word `0x0E08` and queues it through the vendor server dispatcher.
- `CS_UsbServer_SetCurrentConfig` is exported at RVA `0xE440` and jumps to the implementation at `0xE330`. That implementation creates a different vendor-internal envelope containing operation word `0x0F08` plus an argument byte. This is a write path and remains out of scope until the read-only pipeline and physical-device compatibility have been validated.
- The command helpers build a fixed-size internal record and calculate a byte check value from its contents. The record is passed into the vendor server queue; the disassembly does not by itself establish the USB HID report framing, output report ID, endpoint selection, or transport-level serialization.

These observations improve the static map of the vendor DLL but are not a substitute for a tested ABI definition. The application must not call `ProtocolDataParser` with an unbounded buffer or call `SetCurrentConfig` until the exact managed/native structure layout and callback buffer sizes are confirmed.


## Interface selection in diagnostic capture

The HID capture panel now lets the user select a candidate vendor interface explicitly. Before opening it, Rust re-enumerates HID devices and verifies the selected enumeration index together with VID, PID, interface number, Usage Page and Usage. The index is ephemeral and only meaningful for the current enumeration; it is deliberately not exported as a permanent hardware identifier. This reduces the chance of silently opening a different interface after hot-plugging devices, but identical descriptors on multiple physical devices remain indistinguishable without a device path or serial number.

## Parser and command-envelope disassembly (x64)

The native export `CS_ProtocolDataParser` is a jump thunk to `ProtocolDataParser` at RVA `0x59A0`. Under the Windows x64 calling convention, the disassembly uses RCX as the input pointer and RDX as the output pointer. **There is no explicit byte-length parameter.** The function walks multiple fixed-offset regions and a 16-iteration table; later iterations address input blocks beginning at offsets through at least `0x1E00`, with additional count-dependent reads inside each block. This makes it unsafe to pass an arbitrary HID input report buffer to this parser, even when the first bytes look plausible. The exact managed array/structure sizes and marshaling rules must be recovered before any invocation.

The export `CS_UsbServer_ReadConfig` at RVA `0xE320` jumps to its implementation at `0xE210`, which creates an internal fixed-size command record with operation word `0x0E08` and computes a trailing check byte before queuing it through the vendor server dispatcher. The export `CS_UsbServer_SetCurrentConfig` at RVA `0xE440` jumps to implementation `0xE330`; it creates a separate record with operation word `0x0F08`, an enable/flag byte, and the supplied argument byte. These are **vendor-internal command envelopes**, not raw HID report bytes. The exact transport framing, report ID, output report size and server callback buffer lengths remain unverified.

This confirms why the application does not load or call the vendor DLL yet: a wrong pointer size or lifetime, an undersized parser buffer, or an incorrect endpoint could cause an access violation or send the wrong operation. The safe next step is to recover the managed `UsbCommand`/configuration structure layouts and callback contract, then validate the vendor read path on an actual mouse before considering any write path.

## Managed callback and configuration structure recovered from .NET metadata

The .NET metadata and IL of the supplied EXE now give a more exact contract:

- `OnUsbDataReceived.Invoke` is `void(IntPtr packet, int packetLength, IntPtr receivedData, int receivedLength)`. `UsbServer.Start(inputPath, outputPath, OnDataReceived)` creates this delegate, stores both the native and managed delegates in static fields (keeping them alive), and passes the native callback to `CS_UsbServer_Start`.
- `UserUsbDataReceived` copies exactly `packetLength` bytes from the first pointer into a managed byte array. It populates `ReportId`, `id`, and `CommandStatus` from bytes 0, 1, and 2; constructs `address` as `(byte[3] << 8) | byte[4]`; allocates a 10-byte `command` array and copies packet bytes 6–15 into it. If `receivedLength > 0`, it copies that many bytes from the second pointer to `receivedData`. The IL also sets the `command` field to null on the non-positive-received-length branch; that quirk should be preserved or explicitly handled if this adapter is ever reimplemented.
- Vendor constants in `DriverLib.DataParser` are `USB_PACKET_SIZE=17`, `USB_PACKET_DATA_SIZE=10`, `MAX_FLASH_SIZE=6912`, `MAX_DPI_CONFIG=8`, `MAX_KEY_COUNT=16`, `MAX_MACRO_COUNT=70`, `MAX_MACRO_NAME_LENGTH=30`, and `MAX_SHURTCUT_ACTION_COUNT=6`. These are vendor constants, not yet validated observed report sizes from this mouse.
- `FlashDataMap` is a sequential managed value type containing `MouseConfig`, `DPIConfig[]`, `DPILed`, `LedBar`, `KeyFunMap[]`, `ShortCutKey[]`, and `MacroKey[]`. FieldMarshal metadata describes fixed inline arrays: eight `DPIConfig` entries; sixteen `KeyFunMap`, `ShortCutKey` and `MacroKey` entries; three color bytes for `DPIConfig` and `LedBar`; six `MacroContext` entries for each shortcut; 30 name bytes and 70 `MacroContext` entries for each macro; and two value bytes per `MacroContext`. `MacroContext` itself has byte fields `keyState` and `type`, a two-byte value array and a 32-bit delay field.
- The wrapper allocates the destination using `Marshal.SizeOf(typeof(FlashDataMap))`; therefore the managed structure size and its default packing are relevant. The byte-array FieldMarshal lengths above must be mirrored exactly before a native destination structure could be allocated in Rust. No Rust FFI call is made yet.
- The native parser declaration is `void CS_ProtocolDataParser(byte[] data, IntPtr destination)`; the native function has **no input-length parameter**. The app must not call it with the short HID input reports returned by the current diagnostic capture. The managed constant `MAX_FLASH_SIZE=6912` is a useful size constraint, but the complete response buffer format, length and parser preconditions still need validation from the vendor transport and a physical device.

The vendor finder wrapper also accepts two path buffers and VID/PID integer arguments before `UsbServer.Start` is called. The returned endpoint/path values have not yet been proven against this exact device; the app therefore continues to use its independent HIDAPI read-only diagnostic path rather than invoking the vendor finder or server.

## Diagnostic packet preview in the app

The HID diagnostic panel now recognizes a report only when its captured byte length is exactly 17 and then shows a conservative structural preview based on the managed callback offsets: report ID (byte 0), command ID (byte 1), status (byte 2), 16-bit address (bytes 3–4, big-endian), unclassified byte 5, ten payload bytes (6–15), and unclassified trailing byte (16). This matches the fields the managed callback extracts from a packet and the vendor constant `USB_PACKET_SIZE=17` / `USB_PACKET_DATA_SIZE=10`.

The preview deliberately does **not** call either unknown byte a checksum or infer command semantics. It is not a request generator, does not send anything to the mouse, and does not prove that a 17-byte report from a selected HID interface is the configuration channel. Reports of every other length remain raw hex only.
