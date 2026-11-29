use crate::error::AppError;

#[cfg(target_os = "windows")]
const MODIFIER_RELEASE_POLL_INTERVAL_MS: u64 = 10;
#[cfg(target_os = "windows")]
const MODIFIER_RELEASE_MAX_WAIT_CYCLES: usize = 50;

#[cfg(any(target_os = "windows", test))]
fn wait_until_modifiers_released(
    mut any_modifier_is_down: impl FnMut() -> bool,
    mut pause: impl FnMut(),
    max_wait_cycles: usize,
) -> bool {
    for cycle in 0..=max_wait_cycles {
        if !any_modifier_is_down() {
            return true;
        }
        if cycle < max_wait_cycles {
            pause();
        }
    }
    false
}

/// The modifier keys by their virtual-key code and name, as Windows has them.
#[cfg(target_os = "windows")]
const MODIFIERS: [(u16, &str); 8] = [
    (0xA0, "LeftShift"),
    (0xA1, "RightShift"),
    (0xA2, "LeftCtrl"),
    (0xA3, "RightCtrl"),
    (0xA4, "LeftAlt"),
    (0xA5, "RightAlt"),
    (0x5B, "LeftWin"),
    (0x5C, "RightWin"),
];

/// A key no keyboard has, pressed between an Alt or Windows key going down and up so that
/// its release is not taken as a tap of it, which opens a menu bar or the Start menu.
#[cfg(any(target_os = "windows", test))]
const MASK_KEY: u16 = 0xE8;

/// The keys to send to let the given modifiers go: the mask key first where one of them
/// would open a menu, then each one's release, marked extended for the keys on the right.
#[cfg(any(target_os = "windows", test))]
fn release_plan(held: &[u16]) -> Vec<(u16, bool, bool)> {
    let mut plan = Vec::new();
    if held
        .iter()
        .any(|key| matches!(key, 0xA4 | 0xA5 | 0x5B | 0x5C))
    {
        plan.push((MASK_KEY, false, false));
        plan.push((MASK_KEY, true, false));
    }
    for key in held {
        let extended = matches!(key, 0xA3 | 0xA5 | 0x5B | 0x5C);
        plan.push((*key, true, extended));
    }
    plan
}

/// The modifier keys the system holds down now.
#[cfg(target_os = "windows")]
fn modifiers_down() -> Vec<(u16, &'static str)> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

    MODIFIERS
        .into_iter()
        .filter(|(virtual_key, _)| unsafe { GetAsyncKeyState(*virtual_key as i32) } < 0)
        .collect()
}

#[cfg(target_os = "windows")]
fn send_key(virtual_key: u16, up: bool, extended: bool) {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY,
        KEYEVENTF_KEYUP,
    };
    let mut flags = 0;
    if up {
        flags |= KEYEVENTF_KEYUP;
    }
    if extended {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    let input = INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: virtual_key,
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    unsafe { SendInput(1, &input, std::mem::size_of::<INPUT>() as i32) };
}

/// Lets the given keys go for the system, without a menu opening.
#[cfg(target_os = "windows")]
pub(crate) fn release(held: &[u16]) {
    for (key, up, extended) in release_plan(held) {
        send_key(key, up, extended);
    }
}

#[cfg(any(target_os = "windows", test))]
fn names(held: &[(u16, &str)]) -> String {
    held.iter()
        .map(|(_, name)| *name)
        .collect::<Vec<_>>()
        .join("+")
}

#[cfg(target_os = "windows")]
fn any_modifier_is_down() -> bool {
    !modifiers_down().is_empty()
}

#[cfg(target_os = "windows")]
pub fn wait_for_modifier_release() -> Result<(), AppError> {
    let released = wait_until_modifiers_released(
        any_modifier_is_down,
        || {
            std::thread::sleep(std::time::Duration::from_millis(
                MODIFIER_RELEASE_POLL_INTERVAL_MS,
            ));
        },
        MODIFIER_RELEASE_MAX_WAIT_CYCLES,
    );

    if released {
        return Ok(());
    }
    // Still down after half a second: most likely a key the system missed the release of.
    // It is let go for the system, rather than the dictation lost.
    let held = modifiers_down();
    release(&held.iter().map(|(key, _)| *key).collect::<Vec<_>>());
    std::thread::sleep(std::time::Duration::from_millis(
        MODIFIER_RELEASE_POLL_INTERVAL_MS * 2,
    ));
    let left = modifiers_down();
    if left.is_empty() {
        crate::applog::note(
            "output",
            &format!("let go of keys held down for 500 ms: {}", names(&held)),
        );
        return Ok(());
    }
    crate::applog::note(
        "output",
        &format!("keys still held down, no text typed: {}", names(&left)),
    );
    Err(AppError::Output(format!(
        "Windows modifier keys remained pressed ({}); skipped simulated input",
        names(&left)
    )))
}

#[cfg(not(target_os = "windows"))]
pub fn wait_for_modifier_release() -> Result<(), AppError> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    #[test]
    fn waits_until_pressed_modifiers_are_released() {
        let mut states = VecDeque::from([true, true, false]);
        let mut sleeps = 0;

        let released = wait_until_modifiers_released(
            || states.pop_front().expect("probe called too many times"),
            || sleeps += 1,
            50,
        );

        assert!(released);
        assert_eq!(sleeps, 2);
    }

    #[test]
    fn times_out_when_modifier_remains_pressed() {
        let mut checks = 0;
        let mut sleeps = 0;

        let released = wait_until_modifiers_released(
            || {
                checks += 1;
                true
            },
            || sleeps += 1,
            2,
        );

        assert!(!released);
        assert_eq!(checks, 3);
        assert_eq!(sleeps, 2);
    }

    #[test]
    fn lets_alt_go_after_a_mask_key_so_no_menu_opens() {
        assert_eq!(
            release_plan(&[0xA5, 0xA2]),
            vec![
                (MASK_KEY, false, false),
                (MASK_KEY, true, false),
                (0xA5, true, true),
                (0xA2, true, false),
            ]
        );
        // Shift or Ctrl alone open nothing.
        assert_eq!(release_plan(&[0xA0]), vec![(0xA0, true, false)]);
        assert_eq!(
            names(&[(0xA5, "RightAlt"), (0xA0, "LeftShift")]),
            "RightAlt+LeftShift"
        );
    }

    #[test]
    fn returns_immediately_when_no_modifier_is_pressed() {
        let mut sleeps = 0;

        let released = wait_until_modifiers_released(|| false, || sleeps += 1, 50);

        assert!(released);
        assert_eq!(sleeps, 0);
    }
}
