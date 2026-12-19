use serde::Serialize;
use tauri::Manager;

mod vendor_driver;
use vendor_driver::VendorDriverStatus;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct HidDeviceInfo {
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
        .map(|device| HidDeviceInfo {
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
        .invoke_handler(tauri::generate_handler![list_hid_devices, open_mouse_settings, install_vendor_driver_runtime, get_vendor_driver_runtime_status])
        .run(tauri::generate_context!())
        .expect("error while running Phantom Control");
}
