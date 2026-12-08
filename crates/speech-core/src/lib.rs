//! The polish rules, the spoken commands and the context they read, shared by
//! the desktop app and the iOS keyboard.

pub mod context_profiles;
pub mod context_types;
pub mod dictation;
pub mod direct_replace;
pub mod error;
pub mod llm;
pub mod log;
pub mod voice_intent;

/// The version of these rules, which the iOS keyboard shows beside the desktop's.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
