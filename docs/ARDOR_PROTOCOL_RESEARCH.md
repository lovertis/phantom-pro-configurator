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

The bundled `Mouse Drive Beta.exe` is a 32-bit Windows PE executable with a CLR/.NET runtime header and an `mscoree.dll!_CorExeMain` entry point. This means the next productive static-analysis step is managed-assembly metadata/decompilation, rather than treating it as a native driver binary. The current environment did not include a .NET decompiler, so no method bodies or command serialization have been recovered yet.

## Native interface names found in executable strings

Static strings in `Mouse Drive Beta.exe` include names such as:

- `HidD_GetAttributes`, `HidD_SetFeature`
- `UsbServer_ReadConfig`, `UsbServer_ReadCurrentDPI`, `UsbServer_ReadReportRate`
- `UsbServer_WriteCommand`, `UsbServer_InitWriteCommand`, `UsbServer_SetCurrentConfig`
- `UsbServer_ReadBatteryLevel`, `UsbServer_ReadDPILed`
- `UsbServer_EnterDonglePair`, `UsbServer_SetLongRangeMode`

These names are useful reverse-engineering leads only. The executable appears to use an internal USB/HID server layer, but exported names alone do not reveal argument layouts, report IDs, checksums, or safe command sequences.

## Safety boundary

- Do not send guessed Feature Reports or Output Reports.
- Do not perform firmware-update, pairing, flash-write, or reset operations during protocol discovery.
- First recover the native function signatures and command serialization from static analysis, then validate read-only commands against a physical device.
- Implement settings writes only after the exact report format and persistence behavior are confirmed.

## Current implementation

The app currently enumerates HID devices and imports bounded profile values from a matching INI. It does not read or write device reports. This is intentional until the transport protocol is verified.
