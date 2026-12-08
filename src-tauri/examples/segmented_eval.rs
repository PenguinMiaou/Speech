//! Recognizes each clip of an eval set two ways and writes both for `tools/eval/score.py`:
//! whole, as a dictation is recognized when it ends, and settled at its pauses as while it is
//! recorded, with only what follows the last pause left for the end. The time written is the
//! time after the end: all of it for the whole clip, the rest only for the settled one.
//! Prints counts and times, never text.
//!
//! `cargo run --release --example segmented_eval -- --dir <dir> --label <label>
//!     --model <gguf> --worker <ot-stt-worker> [--vocab-file <json>]`

use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use opentypeless_lib::local_stt::{WorkerCommand, WorkerSupervisor};
use opentypeless_lib::stt::live::{joined, settle_offline, tail_prompt, without_echo};
use serde_json::{json, Value};

fn arg(name: &str) -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1).cloned())
}

/// The samples of a 16 kHz mono 16-bit wave file.
fn samples(path: &str) -> Option<Vec<i16>> {
    let bytes = std::fs::read(path).ok()?;
    let data = bytes.windows(4).position(|w| w == b"data")? + 8;
    Some(
        bytes[data..]
            .chunks_exact(2)
            .map(|pair| i16::from_le_bytes([pair[0], pair[1]]))
            .collect(),
    )
}

fn pcm(samples: &[i16]) -> Vec<f32> {
    samples.iter().map(|s| *s as f32 / 32768.0).collect()
}

fn main() {
    let dir = arg("--dir").expect("--dir");
    let label = arg("--label").expect("--label");
    let model = PathBuf::from(arg("--model").expect("--model"));
    let vocabulary: Vec<String> = arg("--vocab-file")
        .map(|path| serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap())
        .unwrap_or_default();
    let supervisor = Arc::new(WorkerSupervisor::new(
        WorkerCommand {
            program: arg("--worker").expect("--worker").into(),
            args: vec!["serve".to_string()],
        },
        Duration::from_secs(115),
        Duration::from_secs(600),
    ));
    supervisor.ensure_loaded(&model).unwrap();

    let manifest: Value =
        serde_json::from_str(&std::fs::read_to_string(format!("{dir}/manifest.json")).unwrap())
            .unwrap();
    let mut whole_out =
        std::fs::File::create(format!("{dir}/results/{label}-whole.jsonl")).unwrap();
    let mut settled_out =
        std::fs::File::create(format!("{dir}/results/{label}-settled.jsonl")).unwrap();
    let (mut whole_ms, mut tail_ms, mut settled_clips) = (Vec::new(), Vec::new(), 0);

    for item in manifest["items"].as_array().unwrap() {
        let Some(audio) = item["wav"].as_str().and_then(samples) else {
            continue;
        };
        let recognize = |piece: &[i16], prompt: Option<String>| {
            supervisor.transcribe(&model, &pcm(piece), vocabulary.clone(), prompt)
        };

        let started = Instant::now();
        let whole = recognize(&audio, None);
        let whole_secs = started.elapsed().as_secs_f64();

        let settled = settle_offline(&audio, recognize);
        let started = Instant::now();
        let text = settled.and_then(|settled| {
            if settled.up_to > 0 {
                settled_clips += 1;
            }
            let rest = &audio[settled.up_to..];
            let tail = if rest.len() < 8_000 {
                Ok(String::new())
            } else {
                recognize(rest, tail_prompt(&settled.text))
            };
            tail.map(|tail| joined(&settled.text, &without_echo(&settled.text, &tail)))
        });
        let tail_secs = started.elapsed().as_secs_f64();

        whole_ms.push((whole_secs * 1000.0) as u64);
        tail_ms.push((tail_secs * 1000.0) as u64);
        for (out, result, secs) in [
            (&mut whole_out, whole, whole_secs),
            (&mut settled_out, text, tail_secs),
        ] {
            let (text, err) = match result {
                Ok(text) => (text, Value::Null),
                Err(error) => (
                    String::new(),
                    json!(format!("{error:?}").chars().take(40).collect::<String>()),
                ),
            };
            writeln!(
                out,
                "{}",
                json!({"idx": item["idx"], "text": text, "lang": "", "err": err, "secs": secs})
            )
            .unwrap();
        }
    }
    let p = |values: &mut Vec<u64>, q: f64| {
        values.sort_unstable();
        values[((values.len() as f64 * q) as usize).min(values.len() - 1)]
    };
    println!(
        "clips {} settled-before-end {} | after the end, whole p50 {} p90 {} ms; settled p50 {} p90 {} ms",
        whole_ms.len(),
        settled_clips,
        p(&mut whole_ms, 0.5),
        p(&mut whole_ms, 0.9),
        p(&mut tail_ms, 0.5),
        p(&mut tail_ms, 0.9)
    );
}
