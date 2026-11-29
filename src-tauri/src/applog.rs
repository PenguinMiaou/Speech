//! A plain record of what the app did and what went wrong, kept in a file on this machine
//! so that a fault can be looked into afterwards. It holds states, counts and error
//! messages, and never what was said, typed or read.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// A log that has grown past this is put aside as the old one, and a new one begun.
const LARGEST: u64 = 1_000_000;
/// The longest a single entry may be, in characters.
const LONGEST_ENTRY: usize = 400;

static FILE: OnceLock<PathBuf> = OnceLock::new();
static WRITING: Mutex<()> = Mutex::new(());

pub fn init(data_dir: &Path) {
    let _ = FILE.set(data_dir.join("speech.log"));
    note(
        "app",
        &format!(
            "started {} on {} {}{}",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH,
            processor()
        ),
    );
}

/// What the processor can do, where the speech models depend on it.
fn processor() -> String {
    #[cfg(target_arch = "x86_64")]
    {
        let has = |name: &str, there: bool| {
            if there {
                format!(" {name}")
            } else {
                String::new()
            }
        };
        format!(
            ",{}{}{}{}",
            has("avx", std::is_x86_feature_detected!("avx")),
            has("avx2", std::is_x86_feature_detected!("avx2")),
            has("fma", std::is_x86_feature_detected!("fma")),
            has("avx512f", std::is_x86_feature_detected!("avx512f")),
        )
    }
    #[cfg(not(target_arch = "x86_64"))]
    String::new()
}

/// Where the log is kept, once the app has started.
pub fn path() -> Option<PathBuf> {
    FILE.get().cloned()
}

/// One entry as it is written: the time, the part of the app, and what happened on one
/// line of bounded length.
pub fn entry(when: &str, area: &str, what: &str) -> String {
    let what: String = what
        .chars()
        .map(|each| if each.is_control() { ' ' } else { each })
        .take(LONGEST_ENTRY)
        .collect();
    format!("{when} {area} {}\n", what.trim())
}

/// Adds an entry to the file at `path`, putting a file that has grown too large aside.
pub fn write(path: &Path, line: &str) -> std::io::Result<()> {
    if std::fs::metadata(path).is_ok_and(|file| file.len() > LARGEST) {
        let _ = std::fs::rename(path, path.with_extension("old.log"));
    }
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?
        .write_all(line.as_bytes())
}

/// Records that something happened. `what` must not hold anything said, typed or read.
pub fn note(area: &str, what: &str) {
    let Some(path) = FILE.get() else { return };
    let when = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let _held = WRITING
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let _ = write(path, &entry(&when, area, what));
}

/// The events of the back end that say how a dictation went, kept in the log: none of
/// them carries what was said or typed.
pub const FOLLOWED: [&str; 7] = [
    "pipeline:state",
    "pipeline:timing",
    "pipeline:error",
    "pipeline:warning",
    "pipeline:insert_result",
    "hotkey:registration-failed",
    "hotkey:registration-recovered",
];

/// The fields of an event's payload that are logged.
const LOGGED_FIELDS: [&str; 14] = [
    "code",
    "status",
    "strategyUsed",
    "charsInserted",
    "charsCopied",
    "warningCode",
    "retry_count",
    "stt_ms",
    "llm_ms",
    "output_ms",
    "save_ms",
    "total_ms",
    "recording_ms",
    "retryCount",
];

/// The entry for one of the [`FOLLOWED`] events, by the area of the app it is of.
pub fn event_entry(event: &str, payload: &str) -> Option<(&'static str, String)> {
    let area = if event.starts_with("hotkey:") {
        "hotkey"
    } else {
        "dictation"
    };
    let name = event.split(':').nth(1)?;
    if !FOLLOWED.contains(&event) {
        return None;
    }
    let payload = payload.trim();
    // A plain value such as a state is shown bare; of a payload of fields only codes, states,
    // counts and times, never the details, which may hold an address or a reply.
    let shown = match serde_json::from_str::<serde_json::Value>(payload) {
        Ok(serde_json::Value::String(text)) if event == "pipeline:state" => text,
        Ok(serde_json::Value::Object(fields)) => serde_json::Value::Object(
            fields
                .into_iter()
                .filter(|(name, _)| LOGGED_FIELDS.contains(&name.as_str()))
                .collect(),
        )
        .to_string(),
        _ => String::new(),
    };
    Some((area, format!("{name} {shown}").trim().to_string()))
}

/// Keeps the [`FOLLOWED`] events in the log as they happen.
pub fn follow<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Listener;
    for event in FOLLOWED {
        app.listen_any(event, move |heard| {
            if let Some((area, what)) = event_entry(event, heard.payload()) {
                note(area, &what);
            }
        });
    }
}

/// The most of the log a report carries, the newest part.
const REPORT_LOG_BYTES: usize = 600_000;

/// Words of a setting's name that mark what is the user's own or a secret: such settings
/// are left out of a report, as are long values.
const PRIVATE_SETTINGS: [&str; 16] = [
    "key",
    "token",
    "secret",
    "password",
    "prompt",
    "dictionary",
    "scene",
    "snippet",
    "url",
    "host",
    "path",
    "device",
    "name",
    "text",
    "word",
    "rule",
];

/// Whether a setting's name, read word by word, marks it as private.
fn private_setting(name: &str) -> bool {
    name.to_lowercase().split(['_', '-']).any(|word| {
        let single = word.strip_suffix('s').unwrap_or(word);
        PRIVATE_SETTINGS.contains(&single)
    })
}

/// The settings as a report shows them: only short plain values, none that may be private.
pub fn shareable_settings(settings: &serde_json::Value) -> serde_json::Value {
    let Some(fields) = settings.as_object() else {
        return serde_json::Value::Null;
    };
    let kept = fields
        .iter()
        .filter(|(name, _)| !private_setting(name))
        .filter_map(|(name, value)| match value {
            serde_json::Value::Bool(_) | serde_json::Value::Number(_) => {
                Some((name.clone(), value.clone()))
            }
            serde_json::Value::String(text) if text.chars().count() <= 48 => {
                Some((name.clone(), value.clone()))
            }
            serde_json::Value::Object(_) => {
                let inner = shareable_settings(value);
                (inner.as_object().is_some_and(|inner| !inner.is_empty()))
                    .then(|| (name.clone(), inner))
            }
            _ => None,
        })
        .collect();
    serde_json::Value::Object(kept)
}

/// A report to look into a fault with: the app and machine, the settings that may be shared,
/// the checks of the diagnostics page, and the newest part of the log. It holds nothing
/// said, typed or read, as the log does not.
pub fn report(settings: &serde_json::Value, checks: &serde_json::Value) -> String {
    let mut log = String::new();
    if let Some(path) = path() {
        for file in [path.with_extension("old.log"), path] {
            if let Ok(text) = std::fs::read_to_string(file) {
                log.push_str(&text);
            }
        }
    }
    let start = log.len().saturating_sub(REPORT_LOG_BYTES);
    let start = (start..=log.len())
        .find(|at| log.is_char_boundary(*at))
        .unwrap_or(log.len());
    let pretty =
        |value: &serde_json::Value| serde_json::to_string_pretty(value).unwrap_or_default();
    format!(
        "Speech {} on {} {}{}\nmade {}\n\n## Settings\n{}\n\n## Checks\n{}\n\n## Log\n{}",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH,
        processor(),
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
        pretty(&shareable_settings(settings)),
        pretty(checks),
        &log[start..],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_report_shares_only_these_settings() {
        let shared = shareable_settings(
            &serde_json::to_value(crate::storage::AppConfig::default()).unwrap(),
        );
        let mut names: Vec<String> = Vec::new();
        fn walk(value: &serde_json::Value, prefix: &str, names: &mut Vec<String>) {
            if let Some(fields) = value.as_object() {
                for (name, inner) in fields {
                    let full = format!("{prefix}{name}");
                    if inner.is_object() {
                        walk(inner, &format!("{full}."), names);
                    } else {
                        names.push(full);
                    }
                }
            }
        }
        walk(&shared, "", &mut names);
        println!("{}", names.join("\n"));
        assert!(!names.is_empty());
    }

    #[test]
    fn a_report_shares_no_secret_or_own_setting() {
        let settings = serde_json::json!({
            "llm_api_key": "sk-secret",
            "llm_base_url": "https://inside.example/v1",
            "llm_model": "some-model",
            "llm_prompt": "my words",
            "hotkey_mode": "toggle",
            "streaming_insert_enabled": true,
            "max_recording_seconds": 600,
            "dictionary": ["Name"],
            "input_device": "Mic of someone",
            "translation": {"active_target": "en", "custom_prompt": "x"},
            "notes": "a".repeat(100),
            "custom_scenes": [],
            "correction_rules": [],
        });
        let shared = shareable_settings(&settings);
        assert_eq!(
            shared,
            serde_json::json!({
                "llm_model": "some-model",
                "hotkey_mode": "toggle",
                "streaming_insert_enabled": true,
                "max_recording_seconds": 600,
                "translation": {"active_target": "en"},
            })
        );
    }

    #[test]
    fn a_followed_event_is_kept_short_and_bare() {
        assert_eq!(
            event_entry("pipeline:state", "\"recording\""),
            Some(("dictation", "state recording".to_string()))
        );
        assert_eq!(
            event_entry(
                "pipeline:insert_result",
                r#"{"status":"copiedFallback","strategyUsed":"clipboardPaste","charsInserted":0,"message":"at https://inside.example"}"#
            )
            .unwrap()
            .1,
            r#"insert_result {"charsInserted":0,"status":"copiedFallback","strategyUsed":"clipboardPaste"}"#
        );
        assert_eq!(
            event_entry(
                "pipeline:error",
                r#"{"code":"llm_failed","details":"502 from https://inside.example/v1","retry_count":0}"#
            )
            .unwrap()
            .1,
            r#"error {"code":"llm_failed","retry_count":0}"#
        );
        // A bare text, as a hotkey error is sent, is not kept either.
        assert_eq!(
            event_entry("hotkey:registration-failed", "\"Ctrl+/ taken by Some App\"")
                .unwrap()
                .1,
            "registration-failed"
        );
        assert_eq!(
            event_entry("hotkey:registration-recovered", "null"),
            Some(("hotkey", "registration-recovered".to_string()))
        );
        // What was said is never among them.
        assert_eq!(event_entry("stt:final", "\"hello\""), None);
        assert_eq!(event_entry("pipeline:target_app", "\"Notes\""), None);
    }

    #[test]
    fn an_entry_is_one_line_of_bounded_length() {
        let line = entry("2026-01-01 10:00:00", "meeting", " failed:\nengine\r\n ");
        assert_eq!(line, "2026-01-01 10:00:00 meeting failed: engine\n");
        let long = entry("t", "a", &"x".repeat(5_000));
        assert_eq!(long.chars().count(), "t a \n".len() + LONGEST_ENTRY);
    }

    #[test]
    fn entries_follow_one_another_and_a_large_log_is_put_aside() {
        let dir = std::env::temp_dir().join(format!("ot-applog-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("speech.log");
        let _ = std::fs::remove_file(&path);
        write(&path, "one\n").unwrap();
        write(&path, "two\n").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "one\ntwo\n");

        std::fs::write(&path, vec![b'x'; LARGEST as usize + 1]).unwrap();
        write(&path, "three\n").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "three\n");
        assert!(dir.join("speech.old.log").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
