use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

const MAX_EXE_SIZE: usize = 16 * 1024 * 1024;
const MAX_DLL_SIZE: usize = 4 * 1024 * 1024;
const MAX_RESOURCE_CANDIDATES: usize = 4_096;
const REQUIRED_EXPORTS: [&str; 4] = [
    "CS_UsbServer_Start",
    "CS_UsbServer_ReadConfig",
    "CS_UsbServer_SetCurrentConfig",
    "CS_ProtocolDataParser",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VendorDriverStatus {
    pub installed: bool,
    pub dll_name: Option<String>,
    pub exported_functions: usize,
    pub details: String,
}

#[derive(Debug)]
struct Section {
    virtual_address: u32,
    virtual_size: u32,
    raw_offset: u32,
    raw_size: u32,
}

#[derive(Debug)]
struct PeInfo {
    dll_name: String,
    exports: Vec<String>,
}

fn read_u16(bytes: &[u8], offset: usize) -> Result<u16, String> {
    let slice = bytes.get(offset..offset + 2).ok_or("Повреждённый PE: неожиданное окончание файла")?;
    Ok(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32(bytes: &[u8], offset: usize) -> Result<u32, String> {
    let slice = bytes.get(offset..offset + 4).ok_or("Повреждённый PE: неожиданное окончание файла")?;
    Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn read_c_string(bytes: &[u8], offset: usize, max_len: usize) -> Result<String, String> {
    let tail = bytes.get(offset..).ok_or("Повреждённая строка PE")?;
    let limit = tail.len().min(max_len);
    let end = tail[..limit]
        .iter()
        .position(|byte| *byte == 0)
        .ok_or("Незавершённая строка PE")?;
    let value = &tail[..end];
    if value.is_empty() || !value.iter().all(|byte| byte.is_ascii_graphic() || *byte == b' ') {
        return Err("Недопустимая строка PE".to_owned());
    }
    Ok(String::from_utf8_lossy(value).into_owned())
}

fn rva_to_offset(rva: u32, size_of_headers: u32, sections: &[Section], bytes_len: usize) -> Result<usize, String> {
    if rva < size_of_headers {
        let offset = rva as usize;
        if offset < bytes_len {
            return Ok(offset);
        }
    }

    for section in sections {
        let span = section.virtual_size.max(section.raw_size);
        let end = section.virtual_address.checked_add(span).ok_or("Переполнение RVA в PE")?;
        if rva >= section.virtual_address && rva < end {
            let delta = rva - section.virtual_address;
            if delta >= section.raw_size {
                return Err("Экспорт PE указывает на незаполненную область секции".to_owned());
            }
            let offset = section.raw_offset.checked_add(delta).ok_or("Переполнение смещения PE")? as usize;
            if offset < bytes_len {
                return Ok(offset);
            }
        }
    }

    Err("Не удалось сопоставить RVA PE с данными файла".to_owned())
}

fn inspect_pe(bytes: &[u8]) -> Result<PeInfo, String> {
    if bytes.len() < 0x100 || bytes.get(0..2) != Some(b"MZ") {
        return Err("Это не PE-файл".to_owned());
    }

    let pe_offset = read_u32(bytes, 0x3c)? as usize;
    if bytes.get(pe_offset..pe_offset + 4) != Some(b"PE\0\0") {
        return Err("Не найдена сигнатура PE".to_owned());
    }

    let machine = read_u16(bytes, pe_offset + 4)?;
    if machine != 0x8664 {
        return Err("Встроенная библиотека не является x64 PE".to_owned());
    }

    let section_count = read_u16(bytes, pe_offset + 6)? as usize;
    if section_count == 0 || section_count > 96 {
        return Err("Недопустимое количество секций PE".to_owned());
    }

    let optional_size = read_u16(bytes, pe_offset + 20)? as usize;
    let optional = pe_offset.checked_add(24).ok_or("Переполнение PE")?;
    if optional_size < 120 || read_u16(bytes, optional)? != 0x20b {
        return Err("Ожидался PE32+ (x64)".to_owned());
    }

    let size_of_headers = read_u32(bytes, optional + 60)?;
    let export_rva = read_u32(bytes, optional + 112)?;
    let export_size = read_u32(bytes, optional + 116)?;
    if export_rva == 0 || export_size < 40 {
        return Err("В PE отсутствует таблица экспортов".to_owned());
    }

    let section_table = optional.checked_add(optional_size).ok_or("Переполнение таблицы секций")?;
    let mut sections = Vec::with_capacity(section_count);
    for index in 0..section_count {
        let offset = section_table
            .checked_add(index.checked_mul(40).ok_or("Переполнение секций PE")?)
            .ok_or("Переполнение секций PE")?;
        sections.push(Section {
            virtual_size: read_u32(bytes, offset + 8)?,
            virtual_address: read_u32(bytes, offset + 12)?,
            raw_size: read_u32(bytes, offset + 16)?,
            raw_offset: read_u32(bytes, offset + 20)?,
        });
    }

    let export_offset = rva_to_offset(export_rva, size_of_headers, &sections, bytes.len())?;
    let dll_name_rva = read_u32(bytes, export_offset + 12)?;
    let number_of_names = read_u32(bytes, export_offset + 24)? as usize;
    let names_rva = read_u32(bytes, export_offset + 32)?;
    if number_of_names == 0 || number_of_names > 20_000 {
        return Err("Недопустимое количество экспортов PE".to_owned());
    }

    let dll_name_offset = rva_to_offset(dll_name_rva, size_of_headers, &sections, bytes.len())?;
    let dll_name = read_c_string(bytes, dll_name_offset, 128)?;
    let names_offset = rva_to_offset(names_rva, size_of_headers, &sections, bytes.len())?;
    let names_bytes = number_of_names.checked_mul(4).ok_or("Переполнение таблицы экспортов")?;
    if bytes.get(names_offset..names_offset + names_bytes).is_none() {
        return Err("Обрезана таблица экспортов PE".to_owned());
    }

    let mut exports = Vec::with_capacity(number_of_names);
    for index in 0..number_of_names {
        let name_rva = read_u32(bytes, names_offset + index * 4)?;
        let name_offset = rva_to_offset(name_rva, size_of_headers, &sections, bytes.len())?;
        exports.push(read_c_string(bytes, name_offset, 256)?);
    }

    Ok(PeInfo { dll_name, exports })
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    if input.is_empty() || input.len() % 4 != 0 {
        return Err("Некорректный Base64-код файла драйвера".to_owned());
    }

    fn value(byte: u8) -> Option<u8> {
        match byte {
            b'A'..=b'Z' => Some(byte - b'A'),
            b'a'..=b'z' => Some(byte - b'a' + 26),
            b'0'..=b'9' => Some(byte - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }

    let mut output = Vec::with_capacity(input.len() / 4 * 3);
    let chunks = input.as_bytes().chunks_exact(4);
    let chunk_count = input.len() / 4;
    for (index, chunk) in chunks.enumerate() {
        let last = index + 1 == chunk_count;
        let a = value(chunk[0]).ok_or("Недопустимый символ Base64")? as u32;
        let b = value(chunk[1]).ok_or("Недопустимый символ Base64")? as u32;
        let c_pad = chunk[2] == b'=';
        let d_pad = chunk[3] == b'=';
        if c_pad && !d_pad || (!last && (c_pad || d_pad)) {
            return Err("Некорректное дополнение Base64".to_owned());
        }
        let c = if c_pad { 0 } else { value(chunk[2]).ok_or("Недопустимый символ Base64")? as u32 };
        let d = if d_pad { 0 } else { value(chunk[3]).ok_or("Недопустимый символ Base64")? as u32 };
        if c_pad && (b & 0x0f) != 0 || d_pad && !c_pad && (c & 0x03) != 0 {
            return Err("Неканоническое дополнение Base64".to_owned());
        }
        let bits = (a << 18) | (b << 12) | (c << 6) | d;
        output.push((bits >> 16) as u8);
        if !c_pad {
            output.push((bits >> 8) as u8);
        }
        if !d_pad {
            output.push(bits as u8);
        }
    }
    Ok(output)
}

fn extract_hidusb(exe: &[u8]) -> Result<(Vec<u8>, usize), String> {
    if exe.len() < 1024 || exe.get(0..2) != Some(b"MZ") {
        return Err("Выбранный файл не похож на Windows-драйвер".to_owned());
    }

    let mut cursor = 4usize;
    let mut candidates_checked = 0usize;
    while cursor + 2 <= exe.len() {
        let Some(relative) = exe[cursor..].windows(2).position(|window| window == b"MZ") else {
            break;
        };
        let mz = cursor + relative;
        cursor = mz + 2;
        candidates_checked += 1;
        if candidates_checked > MAX_RESOURCE_CANDIDATES {
            return Err("В EXE слишком много потенциальных встроенных ресурсов.".to_owned());
        }

        if mz < 4 {
            continue;
        }
        let Ok(declared_len) = read_u32(exe, mz - 4) else {
            continue;
        };
        let declared_len = declared_len as usize;
        if !(1024..=MAX_DLL_SIZE).contains(&declared_len) {
            continue;
        }
        let Some(end) = mz.checked_add(declared_len) else {
            continue;
        };
        let Some(candidate) = exe.get(mz..end) else {
            continue;
        };
        let Ok(info) = inspect_pe(candidate) else {
            continue;
        };
        if !info.dll_name.eq_ignore_ascii_case("HIDUsb.dll") {
            continue;
        }
        if !REQUIRED_EXPORTS.iter().all(|required| info.exports.iter().any(|name| name == required)) {
            continue;
        }
        return Ok((candidate.to_vec(), info.exports.len()));
    }

    Err("В EXE не найдена встроенная x64 HIDUsb.dll с ожидаемыми экспортами. Проверьте, что выбран официальный Mouse Drive Beta.exe для Phantom PRO V2.".to_owned())
}

fn runtime_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("vendor-driver").join("x64").join("HIDUsb.dll")
}

pub fn status(app_data_dir: &Path) -> Result<VendorDriverStatus, String> {
    let path = runtime_path(app_data_dir);
    if !path.is_file() {
        return Ok(VendorDriverStatus {
            installed: false,
            dll_name: None,
            exported_functions: 0,
            details: "Библиотека драйвера ещё не подготовлена.".to_owned(),
        });
    }

    let metadata = fs::metadata(&path).map_err(|error| format!("Не удалось проверить библиотеку драйвера: {error}"))?;
    if metadata.len() > MAX_DLL_SIZE as u64 {
        return Err("Сохранённая HID-библиотека превышает допустимый размер.".to_owned());
    }
    let bytes = fs::read(&path).map_err(|error| format!("Не удалось проверить библиотеку драйвера: {error}"))?;
    let info = inspect_pe(&bytes).map_err(|error| format!("Сохранённая библиотека не прошла проверку: {error}"))?;
    if !info.dll_name.eq_ignore_ascii_case("HIDUsb.dll")
        || !REQUIRED_EXPORTS.iter().all(|required| info.exports.iter().any(|name| name == required))
    {
        return Err("Сохранённая HID-библиотека не прошла проверку ожидаемых экспортов.".to_owned());
    }

    Ok(VendorDriverStatus {
        installed: true,
        dll_name: Some(info.dll_name),
        exported_functions: info.exports.len(),
        details: "x64 HIDUsb.dll извлечена; структура PE и ожидаемые экспорты проверены. Цифровая подпись не проверяется. Библиотека пока не загружается; HID-команды не отправляются.".to_owned(),
    })
}

pub fn install(app_data_dir: &Path, source_base64: &str) -> Result<VendorDriverStatus, String> {
    let max_encoded = MAX_EXE_SIZE.div_ceil(3) * 4;
    if source_base64.len() > max_encoded {
        return Err("Размер EXE превышает допустимые 16 МБ.".to_owned());
    }

    let exe = decode_base64(source_base64)?;
    if exe.len() > MAX_EXE_SIZE {
        return Err("Размер EXE превышает допустимые 16 МБ.".to_owned());
    }
    let (dll, export_count) = extract_hidusb(&exe)?;

    let destination = runtime_path(app_data_dir);
    let parent = destination.parent().ok_or("Не удалось определить папку библиотеки")?;
    fs::create_dir_all(parent).map_err(|error| format!("Не удалось создать папку приложения: {error}"))?;

    let temporary = parent.join("HIDUsb.dll.new");
    let mut file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&temporary)
        .map_err(|error| format!("Не удалось подготовить временный файл: {error}"))?;
    file.write_all(&dll).map_err(|error| format!("Не удалось записать библиотеку: {error}"))?;
    file.sync_all().map_err(|error| format!("Не удалось сохранить библиотеку: {error}"))?;
    drop(file);

    let backup = parent.join("HIDUsb.dll.previous");
    if backup.exists() {
        fs::remove_file(&backup).map_err(|error| format!("Не удалось удалить предыдущую резервную копию: {error}"))?;
    }
    let had_previous = destination.exists();
    if had_previous {
        fs::rename(&destination, &backup)
            .map_err(|error| format!("Не удалось безопасно сохранить предыдущую библиотеку: {error}"))?;
    }
    if let Err(error) = fs::rename(&temporary, &destination) {
        if had_previous {
            if let Err(restore_error) = fs::rename(&backup, &destination) {
                return Err(format!(
                    "Не удалось установить новую библиотеку ({error}) и восстановить предыдущую ({restore_error}). Резервная копия оставлена в папке приложения."
                ));
            }
        }
        return Err(format!("Не удалось установить библиотеку; предыдущая версия восстановлена: {error}"));
    }
    if had_previous {
        fs::remove_file(&backup)
            .map_err(|error| format!("Новая библиотека установлена, но не удалось удалить резервную копию: {error}"))?;
    }

    status(app_data_dir).map(|mut result| {
        result.exported_functions = export_count;
        result
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_base64_payload() {
        assert_eq!(decode_base64("SGVsbG8=").unwrap(), b"Hello");
        assert_eq!(decode_base64("AQID").unwrap(), [1, 2, 3]);
    }

    #[test]
    fn rejects_invalid_base64() {
        assert!(decode_base64("not-base64!").is_err());
        assert!(decode_base64("AAAA=AAA").is_err());
        assert!(decode_base64("AB==").is_err());
    }

    #[test]
    fn rejects_non_pe_and_wrong_machine() {
        assert!(inspect_pe(b"not a PE executable").is_err());
        assert!(extract_hidusb(b"MZ this is not a supported executable").is_err());
    }

    #[test]
    fn rejects_source_larger_than_limit_before_decoding() {
        let oversized = "A".repeat((MAX_EXE_SIZE.div_ceil(3) * 4) + 4);
        let error = install(Path::new("."), &oversized).unwrap_err();
        assert!(error.contains("16 МБ"));
    }

    fn write_u16(bytes: &mut [u8], offset: usize, value: u16) {
        bytes[offset..offset + 2].copy_from_slice(&value.to_le_bytes());
    }

    fn write_u32(bytes: &mut [u8], offset: usize, value: u32) {
        bytes[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
    }

    fn sample_hidusb_pe() -> Vec<u8> {
        let mut bytes = vec![0u8; 0x400];
        bytes[0..2].copy_from_slice(b"MZ");
        write_u32(&mut bytes, 0x3c, 0x80);
        bytes[0x80..0x84].copy_from_slice(b"PE\0\0");
        write_u16(&mut bytes, 0x84, 0x8664);
        write_u16(&mut bytes, 0x86, 1);
        write_u16(&mut bytes, 0x94, 0xf0);

        let optional = 0x98;
        write_u16(&mut bytes, optional, 0x20b);
        write_u32(&mut bytes, optional + 60, 0x200);
        write_u32(&mut bytes, optional + 112, 0x1000);
        write_u32(&mut bytes, optional + 116, 0x100);

        let section = optional + 0xf0;
        write_u32(&mut bytes, section + 8, 0x200);
        write_u32(&mut bytes, section + 12, 0x1000);
        write_u32(&mut bytes, section + 16, 0x200);
        write_u32(&mut bytes, section + 20, 0x200);

        let export = 0x200;
        write_u32(&mut bytes, export + 12, 0x1040);
        write_u32(&mut bytes, export + 24, 4);
        write_u32(&mut bytes, export + 32, 0x1050);
        bytes[0x240..0x24b].copy_from_slice(b"HIDUsb.dll\0");

        let names = [
            ("CS_UsbServer_Start", 0x1060u32),
            ("CS_UsbServer_ReadConfig", 0x1080u32),
            ("CS_UsbServer_SetCurrentConfig", 0x10a0u32),
            ("CS_ProtocolDataParser", 0x10c0u32),
        ];
        for (index, (name, rva)) in names.iter().enumerate() {
            write_u32(&mut bytes, 0x250 + index * 4, *rva);
            let offset = 0x200 + (*rva as usize - 0x1000);
            let raw = name.as_bytes();
            bytes[offset..offset + raw.len()].copy_from_slice(raw);
            bytes[offset + raw.len()] = 0;
        }
        bytes
    }

    #[test]
    fn recognizes_expected_vendor_x64_exports() {
        let info = inspect_pe(&sample_hidusb_pe()).unwrap();
        assert_eq!(info.dll_name, "HIDUsb.dll");
        assert_eq!(info.exports.len(), 4);
        assert!(REQUIRED_EXPORTS.iter().all(|name| info.exports.iter().any(|export| export == name)));
    }

    #[test]
    fn rejects_wrong_machine_and_missing_required_exports() {
        let mut wrong_machine = sample_hidusb_pe();
        write_u16(&mut wrong_machine, 0x84, 0x014c);
        assert!(inspect_pe(&wrong_machine).unwrap_err().contains("x64"));

        let mut missing_export = sample_hidusb_pe();
        let name_offset = 0x260;
        missing_export[name_offset..name_offset + 19].copy_from_slice(b"Missing_Export_1234");
        assert!(extract_hidusb(&{
            let mut exe = vec![0u8; 0x200];
            exe.extend_from_slice(&(missing_export.len() as u32).to_le_bytes());
            exe.extend_from_slice(&missing_export);
            exe
        }).is_err());
    }

    #[test]
    fn extracts_only_length_prefixed_matching_embedded_dll() {
        let dll = sample_hidusb_pe();
        let mut exe = vec![0u8; 0x200];
        exe[0..2].copy_from_slice(b"MZ");
        exe.extend_from_slice(&(dll.len() as u32).to_le_bytes());
        exe.extend_from_slice(&dll);
        let (extracted, exports) = extract_hidusb(&exe).unwrap();
        assert_eq!(extracted, dll);
        assert_eq!(exports, REQUIRED_EXPORTS.len());
    }
}
