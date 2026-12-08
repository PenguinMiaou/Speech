//! A provider that replies from a script, for tests of the polish steps.

use std::sync::Mutex;

use async_trait::async_trait;

use super::{ChunkCallback, LlmConfig, LlmProvider, PolishRequest, PolishResponse};
use crate::error::AppError;

/// Replies with the next scripted text, in order. `CREDIT-FAIL` fails for want of credit,
/// any other reply ending in `FAIL` fails at a usage limit, and `PARTIAL-THEN-FAIL` first
/// streams a chunk.
pub struct ScriptedProvider {
    pub replies: Mutex<Vec<&'static str>>,
    pub organized_flags: Mutex<Vec<bool>>,
    pub models: Mutex<Vec<String>>,
    /// Every request, as the provider received it.
    pub requests: Mutex<Vec<PolishRequest>>,
}

#[async_trait]
impl LlmProvider for ScriptedProvider {
    async fn polish(
        &self,
        config: &LlmConfig,
        req: &PolishRequest,
        on_chunk: Option<&ChunkCallback>,
    ) -> Result<PolishResponse, AppError> {
        self.organized_flags.lock().unwrap().push(req.long_speech);
        self.models.lock().unwrap().push(config.model.clone());
        self.requests.lock().unwrap().push(req.clone());
        let reply = self.replies.lock().unwrap().remove(0);
        if reply == "PARTIAL-THEN-FAIL" {
            if let Some(on_chunk) = on_chunk {
                on_chunk("partial");
            }
        }
        if reply == "CREDIT-FAIL" {
            return Err(AppError::LlmQuota("no credit".to_string()));
        }
        if reply.ends_with("FAIL") {
            return Err(AppError::Api {
                status: 429,
                body: "limit".to_string(),
            });
        }
        Ok(PolishResponse {
            polished_text: reply.to_string(),
        })
    }

    fn name(&self) -> &str {
        "scripted"
    }
}

pub fn scripted(replies: Vec<&'static str>) -> ScriptedProvider {
    ScriptedProvider {
        replies: Mutex::new(replies),
        organized_flags: Mutex::new(Vec::new()),
        models: Mutex::new(Vec::new()),
        requests: Mutex::new(Vec::new()),
    }
}
