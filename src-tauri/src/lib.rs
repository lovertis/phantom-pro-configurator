use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::Manager;

mod vendor_driver;
use vendor_driver::VendorDriverStatus;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct HidDeviceInfo {
    device_index: usize,
    vendor_id: u16,
    product_id: u16,
    product_string: Option<String>,
    manufacturer_string: Option<String>,
    interface_number: i32,
    usage_page: u16,
    usage: u16,
    release_number: u16,
    candidate_mode: Option<&'static str>,
    is_vendor_interface: bool,
}

#[tauri::command]
fn list_hid_devices() -> Result<Vec<HidDeviceInfo>, String> {
    let api = hidapi::HidApi::new().map_err(|error| format!("Не удалось инициализировать HIDAPI: {error}"))?;
    let devices = api
        .device_list()
        .enumerate()
        .map(|(device_index, device)| HidDeviceInfo {
            device_index,
            vendor_id: device.vendor_id(),
            product_id: device.product_id(),
            product_string: device.product_string().map(str::to_owned),
            manufacturer_string: device.manufacturer_string().map(str::to_owned),
            interface_number: device.interface_number(),
            usage_page: device.usage_page(),
            usage: device.usage(),
            release_number: device.release_number(),
            candidate_mode: match (device.vendor_id(), device.product_id()) {
                (0x3554, 0xF52E) => Some("wired"),
                (0x3554, 0xF52D) => Some("receiver"),
                _ => None,
            },
            is_vendor_interface: matches!(device.usage_page(), 0xFF03 | 0xFF05),
        })
        .collect();
    Ok(devices)
}



#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct HidReportSample {
    elapsed_ms: u64,
    byte_count: usize,
    report_hex: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct HidCaptureResult {
    vendor_id: u16,
    product_id: u16,
    interface_number: i32,
    usage_page: u16,
    usage: u16,
    duration_ms: u64,
    truncated: bool,
    reports: Vec<HidReportSample>,
}

#[derive(Debug, Clone, Copy)]
struct HidCaptureTarget {
    device_index: usize,
    vendor_id: u16,
    product_id: u16,
    interface_number: i32,
    usage_page: u16,
    usage: u16,
}

fn matches_hid_identity(
    target: HidCaptureTarget,
    device_index: usize,
    vendor_id: u16,
    product_id: u16,
    interface_number: i32,
    usage_page: u16,
    usage: u16,
) -> bool {
    device_index == target.device_index
        && vendor_id == target.vendor_id
        && product_id == target.product_id
        && interface_number == target.interface_number
        && usage_page == target.usage_page
        && usage == target.usage
}

fn validate_capture_request(device_index: usize, vendor_id: u16, product_id: u16, interface_number: i32, usage_page: u16, usage: u16, duration_ms: u64) -> Result<(), String> {
    if vendor_id != 0x3554 || !matches!(product_id, 0xF52E | 0xF52D) {
        return Err("Захват разрешён только для известных кандидатов Phantom PRO V2.".to_owned());
    }
    if device_index > 65_535 || interface_number < -1 || !matches!(usage_page, 0xFF03 | 0xFF05) {
        return Err("Недопустимый HID-интерфейс для захвата.".to_owned());
    }
    if !(500..=5_000).contains(&duration_ms) {
        return Err("Длительность захвата должна быть от 500 до 5000 мс.".to_owned());
    }
    Ok(())
}

#[tauri::command]
fn capture_hid_reports(
    device_index: usize,
    vendor_id: u16,
    product_id: u16,
    interface_number: i32,
    usage_page: u16,
    usage: u16,
    duration_ms: u64,
) -> Result<HidCaptureResult, String> {
    const MAX_REPORTS: usize = 256;
    const MAX_REPORT_BYTES: usize = 1_024;

    validate_capture_request(device_index, vendor_id, product_id, interface_number, usage_page, usage, duration_ms)?;

    let api = hidapi::HidApi::new()
        .map_err(|error| format!("Не удалось инициализировать HIDAPI: {error}"))?;
    let target = HidCaptureTarget {
        device_index,
        vendor_id,
        product_id,
        interface_number,
        usage_page,
        usage,
    };
    let info = api
        .device_list()
        .enumerate()
        .find(|(index, device)| {
            matches_hid_identity(
                target,
                *index,
                device.vendor_id(),
                device.product_id(),
                device.interface_number(),
                device.usage_page(),
                device.usage(),
            )
        })
        .map(|(_, device)| device)
        .cloned()
        .ok_or_else(|| {
            "Не найден кандидатный вендорский HID-интерфейс (Usage Page FF03/FF05). Обновите список устройств и проверьте подключение.".to_owned()
        })?;

    let interface_number = info.interface_number();
    let usage_page = info.usage_page();
    let usage = info.usage();
    let device = info
        .open_device(&api)
        .map_err(|error| format!("Не удалось открыть HID-интерфейс для чтения входящих отчётов: {error}"))?;

    let started = Instant::now();
    let mut buffer = [0u8; MAX_REPORT_BYTES];
    let mut reports = Vec::new();

    while started.elapsed() < Duration::from_millis(duration_ms) && reports.len() < MAX_REPORTS {
        let elapsed = started.elapsed();
        let remaining = duration_ms.saturating_sub(elapsed.as_millis() as u64);
        let timeout = remaining.min(50).max(1) as i32;
        let count = device
            .read_timeout(&mut buffer, timeout)
            .map_err(|error| format!("Ошибка чтения HID-отчёта: {error}"))?;

        if count > 0 {
            let report_hex = buffer[..count]
                .iter()
                .map(|byte| format!("{byte:02X}"))
                .collect::<Vec<_>>()
                .join(" ");
            reports.push(HidReportSample {
                elapsed_ms: started.elapsed().as_millis() as u64,
                byte_count: count,
                report_hex,
            });
        }
    }

    Ok(HidCaptureResult {
        vendor_id,
        product_id,
        interface_number,
        usage_page,
        usage,
        duration_ms: started.elapsed().as_millis() as u64,
        truncated: reports.len() >= MAX_REPORTS,
        reports,
    })
}

#[tauri::command]
fn install_vendor_driver_runtime(
    app: tauri::AppHandle,
    source_base64: String,
) -> Result<VendorDriverStatus, String> {
    let app_data_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("Не удалось определить папку данных приложения: {error}"))?;
    vendor_driver::install(&app_data_dir, &source_base64)
}

#[tauri::command]
fn get_vendor_driver_runtime_status(
    app: tauri::AppHandle,
) -> Result<VendorDriverStatus, String> {
    let app_data_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("Не удалось определить папку данных приложения: {error}"))?;
    vendor_driver::status(&app_data_dir)
}

#[tauri::command]
fn open_mouse_settings() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32.exe")
            .args(["shell32.dll,Control_RunDLL", "main.cpl"])
            .spawn()
            .map_err(|error| format!("Не удалось открыть свойства мыши: {error}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Открытие свойств мыши поддерживается только в Windows".to_owned())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![list_hid_devices, open_mouse_settings, capture_hid_reports, install_vendor_driver_runtime, get_vendor_driver_runtime_status])
        .run(tauri::generate_context!())
        .expect("error while running Phantom Control");
}


#[cfg(test)]
mod tests {
    use super::{matches_hid_identity, validate_capture_request, HidCaptureTarget};

    #[test]
    fn only_known_phantom_candidates_can_be_captured() {
        assert!(validate_capture_request(0, 0x3554, 0xF52E, 0, 0xFF03, 1, 3_000).is_ok());
        assert!(validate_capture_request(1, 0x3554, 0xF52D, 0, 0xFF05, 1, 3_000).is_ok());
        assert!(validate_capture_request(0, 0x1234, 0xF52E, 0, 0xFF03, 1, 3_000).is_err());
        assert!(validate_capture_request(0, 0x3554, 0x0001, 0, 0xFF03, 1, 3_000).is_err());
    }

    #[test]
    fn capture_duration_is_bounded() {
        assert!(validate_capture_request(0, 0x3554, 0xF52E, 0, 0xFF03, 1, 499).is_err());
        assert!(validate_capture_request(0, 0x3554, 0xF52E, 0, 0xFF03, 1, 500).is_ok());
        assert!(validate_capture_request(0, 0x3554, 0xF52E, 0, 0xFF03, 1, 5_000).is_ok());
        assert!(validate_capture_request(0, 0x3554, 0xF52E, 0, 0xFF03, 1, 5_001).is_err());
    }

    #[test]
    fn capture_requires_a_vendor_interface_and_valid_index() {
        assert!(validate_capture_request(65_536, 0x3554, 0xF52E, 0, 0xFF03, 1, 3_000).is_err());
        assert!(validate_capture_request(0, 0x3554, 0xF52E, -2, 0xFF03, 1, 3_000).is_err());
        assert!(validate_capture_request(0, 0x3554, 0xF52E, 0, 0x0001, 1, 3_000).is_err());
    }

    #[test]
    fn capture_identity_must_match_all_descriptor_fields() {
        let target = HidCaptureTarget {
            device_index: 3,
            vendor_id: 0x3554,
            product_id: 0xF52E,
            interface_number: 2,
            usage_page: 0xFF03,
            usage: 1,
        };
        assert!(matches_hid_identity(target, 3, 0x3554, 0xF52E, 2, 0xFF03, 1));
        assert!(!matches_hid_identity(target, 4, 0x3554, 0xF52E, 2, 0xFF03, 1));
        assert!(!matches_hid_identity(target, 3, 0x3554, 0xF52D, 2, 0xFF03, 1));
        assert!(!matches_hid_identity(target, 3, 0x3554, 0xF52E, 1, 0xFF03, 1));
        assert!(!matches_hid_identity(target, 3, 0x3554, 0xF52E, 2, 0xFF05, 1));
        assert!(!matches_hid_identity(target, 3, 0x3554, 0xF52E, 2, 0xFF03, 2));
    }
}
