//! The words of a dictation shown while it is recorded, for an engine that recognizes only
//! once it has the audio. As in a meeting, what comes before a pause is recognized and kept,
//! and the words after it are guessed at as often as the machine allows. It is for showing
//! only: the dictation is recognized whole once it ends, as before.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use crate::local_stt::WorkerSupervisor;
use crate::meeting_record::{context, cut_point, Guessing};

/// How often the audio is looked at for a pause or a guess.
const LOOK_EVERY: std::time::Duration = std::time::Duration::from_millis(250);
/// After this many failures in a row, nothing more is guessed in this dictation.
const MOST_FAILURES: usize = 2;
/// A recognition slower than this would hold up the end of each dictation, which waits for
/// the one under way: the machine then shows no words while recording, until the app restarts.
const SLOWEST: std::time::Duration = std::time::Duration::from_millis(2_000);

static TOO_SLOW: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Whether words can be shown while recording on this machine.
pub fn fast_enough() -> bool {
    !TOO_SLOW.load(std::sync::atomic::Ordering::Relaxed)
}

#[derive(Default)]
struct Heard {
    samples: Vec<i16>,
    ended: bool,
}

pub struct Live {
    heard: Arc<Mutex<Heard>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

fn locked(heard: &Mutex<Heard>) -> std::sync::MutexGuard<'_, Heard> {
    heard
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Puts two pieces of recognized text together: with a space between words of a Latin
/// script, without one in Chinese or Japanese.
pub fn joined(before: &str, after: &str) -> String {
    let after = after.trim();
    if before.is_empty() {
        return after.to_string();
    }
    if after.is_empty() {
        return before.to_string();
    }
    let spaced = before
        .chars()
        .last()
        .is_some_and(|c| c.is_ascii_alphanumeric() || c == ',' || c == '.')
        && after
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric());
    if spaced {
        format!("{before} {after}")
    } else {
        format!("{before}{after}")
    }
}

impl Live {
    /// Starts guessing; each text to show goes to `show`.
    pub fn start(
        supervisor: Arc<WorkerSupervisor>,
        model: PathBuf,
        vocabulary: Vec<String>,
        show: tokio::sync::mpsc::UnboundedSender<String>,
    ) -> Self {
        let heard = Arc::new(Mutex::new(Heard::default()));
        let shared = Arc::clone(&heard);
        let thread = std::thread::Builder::new()
            .name("dictation-live".to_string())
            .spawn(move || run(&shared, &supervisor, &model, &vocabulary, &show))
            .ok();
        Self { heard, thread }
    }

    /// Adds 16-bit little-endian audio as it is recorded.
    pub fn feed(&self, chunk: &[u8]) {
        locked(&self.heard).samples.extend(
            chunk
                .chunks_exact(2)
                .map(|pair| i16::from_le_bytes([pair[0], pair[1]])),
        );
    }

    /// Stops guessing, waiting for a guess under way to end.
    pub fn finish(mut self) {
        locked(&self.heard).ended = true;
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for Live {
    fn drop(&mut self) {
        locked(&self.heard).ended = true;
    }
}

fn run(
    heard: &Mutex<Heard>,
    supervisor: &WorkerSupervisor,
    model: &std::path::Path,
    vocabulary: &[String],
    show: &tokio::sync::mpsc::UnboundedSender<String>,
) {
    let mut settled = String::new();
    let mut settled_up_to = 0;
    let mut guessing = Guessing::default();
    let mut failures = 0;
    let recognize = |samples: &[i16], said: &str| {
        let pcm: Vec<f32> = samples.iter().map(|s| *s as f32 / 32768.0).collect();
        let started = std::time::Instant::now();
        let text = supervisor.transcribe(model, &pcm, vocabulary.to_vec(), context(said));
        let took = started.elapsed();
        if took > SLOWEST {
            TOO_SLOW.store(true, std::sync::atomic::Ordering::Relaxed);
            crate::applog::note(
                "stt",
                &format!(
                    "words while recording off: {:.1} s of audio took {} ms",
                    samples.len() as f64 / 16_000.0,
                    took.as_millis()
                ),
            );
        }
        text
    };
    loop {
        std::thread::sleep(LOOK_EVERY);
        let unsettled = {
            let heard = locked(heard);
            if heard.ended {
                return;
            }
            heard.samples[settled_up_to.min(heard.samples.len())..].to_vec()
        };
        let text = if let Some(cut) = cut_point(&unsettled, false) {
            match recognize(&unsettled[..cut], &settled) {
                Ok(text) => {
                    settled = joined(&settled, &text);
                    settled_up_to += cut;
                    guessing.settled();
                    Ok(settled.clone())
                }
                Err(error) => Err(error),
            }
        } else if guessing.due(unsettled.len()) {
            let started = std::time::Instant::now();
            let guess = recognize(&unsettled, &settled);
            guessing.took(unsettled.len(), started.elapsed());
            guess.map(|guess| joined(&settled, &guess))
        } else {
            continue;
        };
        if !fast_enough() {
            return;
        }
        match text {
            Ok(text) => {
                failures = 0;
                if !text.is_empty() && show.send(text).is_err() {
                    return;
                }
            }
            Err(error) => {
                failures += 1;
                tracing::warn!("live dictation text failed: {error}");
                if failures >= MOST_FAILURES {
                    return;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Runs the real recognizer over a recording fed as fast as it is spoken. Needs
    /// LIVE_WORKER (the worker program), LIVE_MODEL (a model file) and LIVE_WAV (16 kHz mono
    /// 16-bit).
    #[test]
    #[ignore]
    fn words_show_while_a_recording_goes_on() {
        let var = |name: &str| std::env::var(name).expect(name);
        let supervisor = Arc::new(WorkerSupervisor::new(
            crate::local_stt::WorkerCommand {
                program: var("LIVE_WORKER").into(),
                args: vec!["serve".to_string()],
            },
            std::time::Duration::from_secs(115),
            std::time::Duration::from_secs(600),
        ));
        let model = PathBuf::from(var("LIVE_MODEL"));
        supervisor.ensure_loaded(&model).unwrap();
        let wav = std::fs::read(var("LIVE_WAV")).unwrap();
        let (show, mut shown) = tokio::sync::mpsc::unbounded_channel();
        let live = Live::start(supervisor, model, Vec::new(), show);
        let started = std::time::Instant::now();
        let mut seen = Vec::new();
        for chunk in wav[44..].chunks(3200) {
            live.feed(chunk);
            std::thread::sleep(std::time::Duration::from_millis(100));
            while let Ok(text) = shown.try_recv() {
                seen.push((started.elapsed().as_millis(), text));
            }
        }
        let ending = std::time::Instant::now();
        live.finish();
        println!("finish waited {} ms", ending.elapsed().as_millis());
        while let Ok(text) = shown.try_recv() {
            seen.push((started.elapsed().as_millis(), text));
        }
        for (at, text) in &seen {
            println!("{at:>6} ms  {text}");
        }
        assert!(!seen.is_empty());
    }

    #[test]
    fn pieces_are_joined_as_their_script_is_written() {
        assert_eq!(joined("", " hello "), "hello");
        assert_eq!(joined("hello", "world"), "hello world");
        assert_eq!(joined("你好", "世界"), "你好世界");
        assert_eq!(joined("我们用", "Claude"), "我们用Claude");
        assert_eq!(joined("done.", "Next"), "done. Next");
        assert_eq!(joined("hi", ""), "hi");
    }
}
