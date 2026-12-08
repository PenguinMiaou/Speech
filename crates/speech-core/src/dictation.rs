//! What becomes of a dictation once it is heard: the user's corrections, polish, and the
//! clean-up of the reply, or what was said when polish fails. The desktop and the iOS
//! keyboard run these same steps.

use std::sync::atomic::AtomicBool;

use crate::context_types::ContextProfile;
use crate::error::{AppError, UserError};
use crate::llm::{self, CorrectionRule, LlmConfig, LlmProvider, PolishRequest};
use crate::voice_intent::{VoiceIntent, VoiceIntentKind, VoiceOutputPlacement};

#[derive(Debug, Clone)]
pub struct DictationInput {
    pub said: String,
    /// What was dictated a moment ago in the same field, kept in memory only.
    pub earlier_text: Option<String>,
    pub dictionary: Vec<String>,
    /// The direct rules: replaced in what was said as soon as it is heard, before polish
    /// reads it. They are not shown to the model.
    pub correction_rules: Vec<(String, String)>,
    /// The rules shown to the model, which applies them where the context fits. Nothing is
    /// replaced before polish, and they are not applied when polish fails.
    pub prompt_correction_rules: Vec<(String, String)>,
    pub style: String,
    pub custom_prompt: Option<String>,
    /// The prompt of the scene the user turned on, if any.
    pub scene_prompt: Option<String>,
    /// Tried once on the same service when the main model fails; empty for none.
    pub fallback_model: String,
    /// `simplified`, `traditional` or `preserve`, as the desktop setting.
    pub chinese_script: String,
    /// `auto`, `spoken` or `none`, as the desktop setting.
    pub punctuation_mode: String,
}

#[derive(Debug, Clone)]
pub struct DictationOutput {
    pub text: String,
    pub polished: bool,
    pub error_code: Option<String>,
}

/// Polishes a plain dictation. When polish fails, the text is what was said, with the user's
/// corrections made, and the error code tells why.
pub async fn finish_dictation(
    provider: &dyn LlmProvider,
    config: &LlmConfig,
    input: DictationInput,
) -> DictationOutput {
    let said = crate::direct_replace::apply(&input.said, &input.correction_rules);
    let fallback_model = input.fallback_model.clone();
    let req = dictation_request(said, input);
    let text_started = AtomicBool::new(false);
    match llm::polish_with_fallback(provider, config, &fallback_model, &req, None, &text_started)
        .await
    {
        Ok(reply) => {
            let text = tidy_reply(&req, &reply.polished_text);
            DictationOutput {
                text: restore_spoken_case(&req, &text),
                polished: true,
                error_code: None,
            }
        }
        Err(error) => {
            tracing::error!("LLM polish failed: {}", error);
            DictationOutput {
                text: unpolished_output(
                    &req.raw_text,
                    req.voice_intent.kind,
                    req.selected_text.as_deref(),
                    req.translate_enabled,
                ),
                polished: false,
                error_code: Some(polish_user_error(&error).code),
            }
        }
    }
}

fn dictation_request(said: String, input: DictationInput) -> PolishRequest {
    let mut req = PolishRequest {
        raw_text: said,
        context: ContextProfile::general_native().summary(),
        dictionary: input.dictionary,
        correction_rules: input
            .prompt_correction_rules
            .into_iter()
            .zip(1..)
            .map(|((pattern, replacement), id)| CorrectionRule {
                id,
                pattern,
                replacement,
                enabled: true,
            })
            .collect(),
        polish_style: input.style,
        mapped_scene_prompt: String::new(),
        active_scene_prompt: input.scene_prompt.unwrap_or_default(),
        polish_custom_prompt: input.custom_prompt.unwrap_or_default(),
        translate_enabled: false,
        target_lang: String::new(),
        selected_text: None,
        operation_id: None,
        voice_intent: VoiceIntent {
            kind: VoiceIntentKind::DictateInsert,
            placement: VoiceOutputPlacement::InsertAtCursor,
            confidence: 1.0,
            search_provider: None,
            payload: None,
            grammar_locale: None,
            fallback_reason: None,
        },
        assistant_name: String::new(),
        long_speech: false,
        // The script and punctuation the user chose, as the desktop adds them.
        layout_habits: llm::writing_rules::writing_rules(
            &input.chinese_script,
            &input.punctuation_mode,
        ),
        earlier_text: input.earlier_text,
    };
    req.long_speech = req.is_long_dictation();
    req
}

/// The writing conventions applied to the polished reply, as they were to its streamed chunks.
pub fn tidy_reply(req: &PolishRequest, polished: &str) -> String {
    if llm::text_style::applies_to(req) {
        llm::text_style::tidy(polished)
    } else {
        polished.to_string()
    }
}

/// Words the model put in capitals go back to the case they were said in.
pub fn restore_spoken_case(req: &PolishRequest, polished: &str) -> String {
    if llm::case_guard::applies_to(req) {
        llm::case_guard::restore_shouted_words(&req.raw_text, polished, &req.dictionary)
    } else {
        polished.to_string()
    }
}

/// Text sent out without polish follows the same writing conventions as polished text.
pub fn unpolished_output(
    text: &str,
    kind: VoiceIntentKind,
    selected_text: Option<&str>,
    translate_enabled: bool,
) -> String {
    let dictation =
        kind == VoiceIntentKind::DictateInsert && selected_text.is_none() && !translate_enabled;
    if dictation {
        llm::text_style::tidy(text)
    } else {
        text.to_string()
    }
}

/// What the user is told when polish fails.
pub fn polish_user_error(error: &AppError) -> UserError {
    if matches!(error, AppError::LlmQuota(_)) {
        return error.to_user_error();
    }

    let code = if matches!(error, AppError::Api { status: 429, .. }) {
        "llm_quota_exceeded"
    } else {
        "llm_failed"
    };
    UserError {
        code: code.to_string(),
        details: Some(error.to_string()),
        retry_count: 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::llm::testing::scripted;

    fn input(said: &str) -> DictationInput {
        DictationInput {
            said: said.to_string(),
            earlier_text: None,
            dictionary: Vec::new(),
            correction_rules: vec![("open ai".to_string(), "OpenAI".to_string())],
            prompt_correction_rules: Vec::new(),
            style: "clean".to_string(),
            custom_prompt: None,
            scene_prompt: None,
            fallback_model: String::new(),
            chinese_script: "preserve".to_string(),
            punctuation_mode: "auto".to_string(),
        }
    }

    fn main_model() -> LlmConfig {
        LlmConfig {
            model: "main".to_string(),
            ..LlmConfig::default()
        }
    }

    #[tokio::test]
    async fn finish_dictation_matches_desktop_steps() {
        let provider = scripted(vec!["  OpenAI MEETING NOTES are ready 好的 "]);
        let output = finish_dictation(
            &provider,
            &LlmConfig::default(),
            input("open ai meeting notes are ready"),
        )
        .await;
        // The correction is made to what was said, before the model reads it.
        let requests = provider.requests.lock().unwrap();
        assert_eq!(requests[0].raw_text, "OpenAI meeting notes are ready");
        // The defaults add no writing rule, as on the desktop.
        assert!(requests[0].layout_habits.is_empty());
        // Tidied (no space between Latin and Chinese, none at the ends) and the words the
        // model shouted are back in the case they were said in.
        assert_eq!(output.text, "OpenAI meeting notes are ready好的");
        assert!(output.polished);
        assert_eq!(output.error_code, None);
    }

    #[tokio::test]
    async fn finish_dictation_falls_back_to_what_was_said() {
        let provider = scripted(vec!["CREDIT-FAIL"]);
        let output = finish_dictation(
            &provider,
            &LlmConfig::default(),
            input("open ai meeting notes are ready"),
        )
        .await;
        assert!(!output.polished);
        assert_eq!(output.error_code.as_deref(), Some("llm_out_of_credit"));
        assert_eq!(output.text, "OpenAI meeting notes are ready");
    }

    #[tokio::test]
    async fn the_fallback_model_polishes_when_the_main_model_fails() {
        let provider = scripted(vec!["FAIL", "polished"]);
        let mut said = input("hello there");
        said.fallback_model = "spare".to_string();
        let output = finish_dictation(&provider, &main_model(), said).await;
        assert_eq!(*provider.models.lock().unwrap(), vec!["main", "spare"]);
        assert!(output.polished);
        assert_eq!(output.text, "polished");
        assert_eq!(output.error_code, None);
    }

    #[tokio::test]
    async fn a_usage_limit_without_a_fallback_model_reports_the_desktop_code() {
        let provider = scripted(vec!["FAIL"]);
        let output = finish_dictation(&provider, &main_model(), input("hello there")).await;
        assert_eq!(*provider.models.lock().unwrap(), vec!["main"]);
        assert!(!output.polished);
        // The code the desktop shows for a 429 from the polish service.
        assert_eq!(output.error_code.as_deref(), Some("llm_quota_exceeded"));
        assert_eq!(output.text, "hello there");
    }

    #[tokio::test]
    async fn the_chosen_settings_reach_the_polish_request() {
        let provider = scripted(vec!["好的"]);
        let mut said = input("hello there");
        said.chinese_script = "simplified".to_string();
        said.punctuation_mode = "none".to_string();
        said.prompt_correction_rules = vec![("cloud code".to_string(), "Claude Code".to_string())];
        said.scene_prompt = Some("Use two short paragraphs.".to_string());
        finish_dictation(&provider, &main_model(), said).await;
        let requests = provider.requests.lock().unwrap();
        assert_eq!(
            requests[0].layout_habits,
            llm::writing_rules::writing_rules("simplified", "none")
        );
        assert_eq!(requests[0].layout_habits.len(), 2);
        assert_eq!(
            requests[0].correction_rules,
            vec![CorrectionRule {
                id: 1,
                pattern: "cloud code".to_string(),
                replacement: "Claude Code".to_string(),
                enabled: true,
            }]
        );
        assert_eq!(requests[0].active_scene_prompt, "Use two short paragraphs.");
        // The rules shown to the model replace nothing beforehand.
        assert_eq!(requests[0].raw_text, "hello there");
    }
}
