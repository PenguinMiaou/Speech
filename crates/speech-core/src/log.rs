//! Where the polish code leaves a line for the app's own log. The app hands
//! over its log writer with [`set_sink`]; until then a line goes nowhere.

use std::sync::RwLock;

static SINK: RwLock<Option<fn(&str)>> = RwLock::new(None);

/// Sends every later [`note`] to `sink`.
pub fn set_sink(sink: fn(&str)) {
    *SINK
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(sink);
}

/// Leaves `what` in the app's log, if the app gave one.
pub fn note(what: &str) {
    let sink = *SINK.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(sink) = sink {
        sink(what);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    static SEEN: Mutex<Vec<String>> = Mutex::new(Vec::new());

    fn collect(what: &str) {
        SEEN.lock().unwrap().push(what.to_string());
    }

    #[test]
    fn note_reaches_the_sink() {
        set_sink(collect);
        note("x");
        assert!(SEEN.lock().unwrap().iter().any(|seen| seen.contains('x')));
    }
}
