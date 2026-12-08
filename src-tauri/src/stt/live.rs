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

/// What recognizing a dictation while it is recorded has settled: the text and how many
/// samples it covers. The end of the dictation recognizes only the samples after these.
#[derive(Debug, Default, Clone)]
pub struct Settled {
    pub text: String,
    pub up_to: usize,
}

/// Settles a whole recording as it would be settled while recorded, for measuring that
/// against recognizing it whole.
pub fn settle_offline<E>(
    samples: &[i16],
    mut recognize: impl FnMut(&[i16], Option<String>) -> Result<String, E>,
) -> Result<Settled, E> {
    let step = 16_000 * LOOK_EVERY.as_millis() as usize / 1_000;
    let mut settled = Settled::default();
    let mut fed = 0;
    while fed < samples.len() {
        fed = (fed + step).min(samples.len());
        if let Some(cut) = cut_point(&samples[settled.up_to..fed], false) {
            let piece = &samples[settled.up_to..settled.up_to + cut];
            let text = recognize(piece, context(&settled.text))?;
            settled.text = joined(&settled.text, &without_echo(&settled.text, &text));
            settled.up_to += cut;
        }
    }
    Ok(settled)
}

/// `tail` without what it repeats of the end of `before`: told what came before, the
/// recognizer sometimes says it again.
pub fn without_echo(before: &str, tail: &str) -> String {
    /// Fewer letters in common than this are taken as chance.
    const SHORTEST_REPEAT: usize = 4;
    /// A tail this long found anywhere near the end of `before` is a repeat of it.
    const WHOLE_REPEAT: usize = 12;
    let letters = |text: &str| -> Vec<(usize, char)> {
        text.char_indices()
            .filter(|(_, c)| c.is_alphanumeric())
            .flat_map(|(at, c)| c.to_lowercase().map(move |lower| (at, lower)))
            .collect()
    };
    let said: Vec<char> = letters(before).into_iter().map(|(_, c)| c).collect();
    let said = &said[said.len().saturating_sub(400)..];
    let heard = letters(tail);
    let heard_chars: Vec<char> = heard.iter().map(|(_, c)| *c).collect();
    if heard_chars.len() >= WHOLE_REPEAT
        && said
            .windows(heard_chars.len())
            .any(|window| window == heard_chars.as_slice())
    {
        return String::new();
    }
    let longest = (SHORTEST_REPEAT..=heard_chars.len().min(said.len()))
        .rev()
        .find(|&k| said.ends_with(&heard_chars[..k]));
    let Some(k) = longest else {
        return tail.to_string();
    };
    let rest = match heard.get(k) {
        Some((at, _)) => &tail[*at..],
        None => "",
    };
    rest.trim_start_matches(|c: char| !c.is_alphanumeric())
        .to_string()
}

/// What the recognizer is told came before the samples left at the end.
pub fn tail_prompt(settled: &str) -> Option<String> {
    context(settled)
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
                    settled = joined(&settled, &without_echo(&settled, &text));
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
            guess.map(|guess| joined(&settled, &without_echo(&settled, &guess)))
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
    fn a_pause_is_settled_while_recording_and_the_rest_is_left_for_the_end() {
        let speech = |seconds: f64| -> Vec<i16> {
            (0..(seconds * 16_000.0) as usize)
                .map(|i| if i % 2 == 0 { 8_000 } else { -8_000 })
                .collect()
        };
        let mut samples = speech(7.0);
        samples.extend(vec![0i16; 9_600]);
        samples.extend(speech(3.0));
        let mut asked: Vec<(usize, Option<String>)> = Vec::new();
        let settled = settle_offline(&samples, |piece, prompt| {
            asked.push((piece.len(), prompt));
            Ok::<_, ()>("first part".to_string())
        })
        .unwrap();
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0].1, None);
        assert!(settled.up_to > 7 * 16_000 && settled.up_to < 7 * 16_000 + 9_600);
        assert_eq!(settled.text, "first part");
        assert_eq!(tail_prompt(&settled.text).as_deref(), Some("first part"));
    }

    #[test]
    fn what_the_recognizer_repeats_of_the_words_before_it_is_left_out() {
        let before =
            "We can help them by bringing in partners, so that they reach the goals sooner.";
        // The whole tail is a repeat of what came before it.
        assert_eq!(
            without_echo(
                before,
                "help them by bringing in partners, so that they reach the goals sooner."
            ),
            ""
        );
        // A repeat at its start, then new words.
        assert_eq!(
            without_echo(
                before,
                "So that they reach the goals sooner. And then we report."
            ),
            "And then we report."
        );
        assert_eq!(
            without_echo("今天先把测试做完", "测试做完，然后发版"),
            "然后发版"
        );
        // Words that only happen to begin the same way stay.
        assert_eq!(without_echo(before, "So we start."), "So we start.");
        assert_eq!(without_echo("", "hello"), "hello");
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
